import { NextRequest, NextResponse } from "next/server";
import { Division, VisitStatus } from "@prisma/client";
import { forbiddenForFieldRole, badRequestResponse, forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { getCustomerServiceBlock } from "@/lib/customers/service-guard";
import { prisma } from "@/lib/prisma";
import { resolveServiceAreaByZip } from "@/lib/service-areas";
import { clearNeedsSchedulingForVisit } from "@/lib/estimates/scheduling";
import { onVisitCancelled, onVisitTimeChanged } from "@/lib/notifications/visit-events";
import { jobInclude, serializeJob } from "@/lib/schedule/queries";
import { resolveCrewAssignmentUserIds, validateAssignmentUpdate } from "@/lib/schedule/time-off";
import { requiresTechnicianAssignment, validateScheduledVisitAssignment } from "@/lib/schedule/visit-assignment";
import { normalizeVisitAssigneeIds } from "@/lib/schedule/assignees";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const fieldDenied = forbiddenForFieldRole(user.role); if (fieldDenied) return fieldDenied;

    const { id } = await params;
    const existing = await prisma.visit.findFirst({
      where: { id, companyId: user.companyId },
      include: { additionalAssignees: { select: { userId: true } } },
    });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const body = await request.json();
    const nextCustomerId =
      body.customerId !== undefined ? (body.customerId as string | null) : existing.customerId;
    if (nextCustomerId) {
      const block = await getCustomerServiceBlock(user.companyId, nextCustomerId);
      if (block) return badRequestResponse(block);
    }

    let serviceAreaId = body.serviceAreaId ?? existing.serviceAreaId;
    if (!body.serviceAreaId && body.zip) {
      const area = await resolveServiceAreaByZip(user.companyId, String(body.zip));
      if (area) serviceAreaId = area.id;
    }

    const nextStart = body.startAt !== undefined ? new Date(body.startAt) : existing.startAt;
    const nextEnd = body.endAt !== undefined ? new Date(body.endAt) : existing.endAt;
    if (Number.isNaN(nextStart.getTime()) || Number.isNaN(nextEnd.getTime())) {
      return badRequestResponse("Enter a valid start and end time");
    }
    if (nextEnd <= nextStart) {
      return badRequestResponse("End time must be after start time");
    }
    const assignmentChanged = body.assignedUserIds !== undefined || body.assignedUserId !== undefined;
    const nextAssignedUserIds = normalizeVisitAssigneeIds(
      body.assignedUserIds,
      body.assignedUserId,
      [
        ...(existing.assignedUserId ? [existing.assignedUserId] : []),
        ...existing.additionalAssignees.map((entry) => entry.userId),
      ]
    );
    if (nextAssignedUserIds.length > 20) {
      return badRequestResponse("A visit can have up to 20 assigned technicians");
    }
    const nextAssignedUserId = nextAssignedUserIds[0] ?? null;
    const nextCrewId =
      body.crewId !== undefined ? (body.crewId ? String(body.crewId) : null) : existing.crewId;

    if (body.status === VisitStatus.COMPLETED && existing.status !== VisitStatus.COMPLETED) return NextResponse.json({error:"Use Finish visit to submit the required cost report."},{status:400});
    const nextStatus =
      body.status !== undefined ? (body.status as VisitStatus) : existing.status;

    if (nextCrewId && nextAssignedUserIds.length) {
      return badRequestResponse("Assign either a crew or individual technicians, not both");
    }

    const crewAssigneeIds = nextCrewId
      ? await resolveCrewAssignmentUserIds(user.companyId, nextCrewId)
      : null;
    if (nextCrewId && crewAssigneeIds === null) return badRequestResponse("Crew not found");
    const availabilityAssigneeIds = nextCrewId ? crewAssigneeIds ?? [] : nextAssignedUserIds;
    const schedulingChanged =
      body.startAt !== undefined ||
      body.endAt !== undefined ||
      assignmentChanged ||
      body.crewId !== undefined ||
      body.status !== undefined;
    const availabilityChecks = await Promise.all(
      schedulingChanged && requiresTechnicianAssignment(nextStatus)
        ? availabilityAssigneeIds.map((employeeId) =>
            validateAssignmentUpdate(user.companyId, employeeId, nextStart, nextEnd, id)
          )
        : []
    );
    const availabilityError = availabilityChecks.find((result) => result.error)?.error;
    if (availabilityError) return badRequestResponse(availabilityError);
    const availabilityWarnings = availabilityChecks
      .map((result) => result.warning)
      .filter((warning): warning is string => Boolean(warning));

    const assignmentError = validateScheduledVisitAssignment(
      nextStatus,
      nextAssignedUserId,
      nextCrewId
    );
    if (assignmentError) return badRequestResponse(assignmentError);

    const visit = await prisma.$transaction(async (tx) => {
      if (assignmentChanged) {
        await tx.visitAssignee.deleteMany({ where: { visitId: id } });
        if (nextAssignedUserIds.length > 1) {
          await tx.visitAssignee.createMany({
            data: nextAssignedUserIds.slice(1).map((userId) => ({ visitId: id, userId })),
          });
        }
      }
      const saved = await tx.visit.update({
        where: { id },
        data: {
        ...(body.title !== undefined ? { title: String(body.title) } : {}),
        ...(body.startAt !== undefined ? { startAt: new Date(body.startAt) } : {}),
        ...(body.endAt !== undefined ? { endAt: new Date(body.endAt) } : {}),
        ...(body.division !== undefined ? { division: body.division as Division } : {}),
        ...(body.status !== undefined ? { status: body.status as VisitStatus } : {}),
        ...(body.propertyId !== undefined ? { propertyId: body.propertyId ?? null } : {}),
        ...(body.customerId !== undefined ? { customerId: body.customerId ?? null } : {}),
        ...(body.tags !== undefined ? { tags: Array.isArray(body.tags) ? body.tags : [] } : {}),
        serviceAreaId,
          ...(assignmentChanged ? { assignedUserId: nextAssignedUserId } : {}),
        ...(body.crewId !== undefined ? { crewId: body.crewId ?? null } : {}),
        ...(body.address !== undefined ? { address: body.address ?? null } : {}),
        ...(body.city !== undefined ? { city: body.city ?? null } : {}),
        ...(body.state !== undefined ? { state: body.state ?? null } : {}),
        ...(body.zip !== undefined ? { zip: body.zip ?? null } : {}),
        ...(body.installDurationDays !== undefined
          ? { installDurationDays: Math.max(1, Number(body.installDurationDays) || 4) }
          : {}),
        },
        include: jobInclude,
      });
      const snapshot = (v: typeof existing) => ({ title: v.title, startAt:v.startAt.toISOString(),
        endAt:v.endAt.toISOString(), status:v.status, assignedUserId:v.assignedUserId, crewId:v.crewId });
      await tx.staffAuditLog.create({data:{companyId:user.companyId,actorId:user.id,entityType:"Visit",entityId:id,
        visitId:id,customerId:saved.customerId, action:saved.status === "CANCELLED" ? "cancel" :
        saved.startAt.getTime() !== existing.startAt.getTime() || saved.endAt.getTime() !== existing.endAt.getTime()
        ? "reschedule" : assignmentChanged ? "assign" : "update",
        before:snapshot(existing),after:snapshot(saved)}});
      return saved;
    });

    await clearNeedsSchedulingForVisit(id);

    const timeChanged =
      (body.startAt !== undefined && nextStart.getTime() !== existing.startAt.getTime()) ||
      (body.endAt !== undefined && nextEnd.getTime() !== existing.endAt.getTime());
    const cancelled =
      body.status === VisitStatus.CANCELLED && existing.status !== VisitStatus.CANCELLED;

    if (cancelled && existing.customerId) {
      void onVisitCancelled(id, user.companyId).catch(() => {});
    } else if (timeChanged && existing.customerId && visit.status !== VisitStatus.CANCELLED && body.notifyCustomer !== false) {
      void onVisitTimeChanged({ visitId: id, companyId: user.companyId }).catch(() => {});
    }

    return NextResponse.json({
      ...serializeJob(visit),
      warning: availabilityWarnings.length ? availabilityWarnings.join(" ") : null,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    return NextResponse.json({ error: "Failed to update visit" }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const fieldDenied = forbiddenForFieldRole(user.role); if (fieldDenied) return fieldDenied;

    const { id } = await params;
    const existing = await prisma.visit.findFirst({ where: { id, companyId: user.companyId } });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    await prisma.$transaction([
      prisma.visit.update({ where: { id }, data: { status: VisitStatus.CANCELLED } }),
      prisma.staffAuditLog.create({data:{ companyId:user.companyId, actorId:user.id, entityType:"Visit",entityId:id,
        visitId:id,customerId:existing.customerId,action:"cancel",before:{status:existing.status},after:{status:"CANCELLED",title:existing.title} }})
    ]);
    if (existing.customerId) {
      void onVisitCancelled(id, user.companyId).catch(() => {});
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    return NextResponse.json({ error: "Failed to cancel visit" }, { status: 500 });
  }
}
