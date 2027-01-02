import { draftWindow } from "@/lib/schedule/draft-window";
import { holidayLightingFeaturesEnabled } from "@/lib/company/features";
import { isHolidayLightingCompany } from "@/lib/company/industry";
import { NextRequest, NextResponse } from "next/server";
import { Division, VisitStatus } from "@prisma/client";
import { forbiddenForFieldRole, badRequestResponse, forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { getCustomerServiceBlock } from "@/lib/customers/service-guard";
import { isFieldRole } from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { resolveServiceAreaByZip } from "@/lib/service-areas";
import { jobInclude, listScheduleJobs, serializeJob } from "@/lib/schedule/queries";
import type { ScheduleFilters } from "@/lib/schedule/types";
import { onVisitTimeChanged } from "@/lib/notifications/visit-events";
import { resolveCrewAssignmentUserIds, validateAssignmentUpdate } from "@/lib/schedule/time-off";
import { requiresTechnicianAssignment, validateScheduledVisitAssignment } from "@/lib/schedule/visit-assignment";
import { syncVisitChecklists } from "@/lib/checklists/apply";
import { syncCallbackTag } from "@/lib/checklists/callback";
import { normalizeVisitAssigneeIds } from "@/lib/schedule/assignees";
import { writeStaffAuditLog } from "@/lib/audit/staff-audit";

function parseFilters(searchParams: URLSearchParams): ScheduleFilters {
  return {
    serviceAreaIds: searchParams.getAll("serviceAreaIds").filter(Boolean),
    userIds: searchParams.getAll("userIds").filter(Boolean),
    crewIds: searchParams.getAll("crewIds").filter(Boolean),
    divisions: searchParams.getAll("divisions").filter(Boolean) as ("INSTALL" | "SERVICE" | "HOLIDAY_LIGHTS")[],
  };
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = request.nextUrl;
    const startParam = searchParams.get("start");
    const endParam = searchParams.get("end");
    if (!startParam || !endParam) return badRequestResponse("start and end query params are required");

    const start = new Date(startParam);
    const end = new Date(endParam);

    // Field roles must not see company-wide board; force assignee scope.
    if (isFieldRole(user.role)) {
      const { fieldScheduleWhere } = await import("@/lib/field/access");
      const { serializeVisits, visitInclude } = await import("@/lib/visits/queries");
      const assigneeWhere = await fieldScheduleWhere(user);
      const visits = await prisma.visit.findMany({
        where: {
          ...assigneeWhere,
          status: { notIn: [VisitStatus.CANCELLED, VisitStatus.UNSCHEDULED] },
          startAt: { lt: end },
          endAt: { gt: start },
        },
        include: visitInclude,
        orderBy: { startAt: "asc" },
      });
      return NextResponse.json(await serializeVisits(visits, { repairAddresses: true }));
    }

    const jobs = await listScheduleJobs(user.companyId, start, end, parseFilters(searchParams));
    return NextResponse.json(jobs);
  } catch {
    return unauthorizedResponse();
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const body = await request.json();
    const {
      title,
      startAt: requestedStart,
      endAt: requestedEnd,
      division,
      serviceAreaId,
      assignedUserId,
      assignedUserIds,
      crewId,
      customerId,
      propertyId,
      tags,
      address,
      city,
      state,
      zip,
      callSessionId,
    } = body;

    const company = await prisma.company.findUnique({where: {id: user.companyId}});
    const { startAt, endAt } = body.draftTomorrow === true && body.status === "UNSCHEDULED"
      ? draftWindow(company?.timezone) : { startAt: requestedStart, endAt: requestedEnd };
    const holiday = isHolidayLightingCompany(company);
    const effectiveDivision = division || (holiday ? Division.HOLIDAY_LIGHTS : Division.SERVICE);
    if (!Object.values(Division).includes(effectiveDivision)) return badRequestResponse("Invalid job type");
    if (effectiveDivision === Division.HOLIDAY_LIGHTS && !holidayLightingFeaturesEnabled(company)) {
      return badRequestResponse("Holiday lighting is disabled for this company");
    }
    const defaultTitles = ["New visit", "Service visit", "Service call", "Service appointment", ""];
    const effectiveTitle = holiday && defaultTitles.includes(String(title ?? "").trim()) ? "Holiday lighting appointment" : title;
    const requestedAssigneeIds = normalizeVisitAssigneeIds(
      assignedUserIds,
      assignedUserId
    );
    if (requestedAssigneeIds.length > 20) {
      return badRequestResponse("A visit can have up to 20 assigned technicians");
    }

    if (isFieldRole(user.role)) {
      // Field self-schedule: must assign only to self, no crew.
      if (crewId) {
        return forbiddenResponse("Field roles may not assign crew on self-scheduled visits");
      }
      if (requestedAssigneeIds.some((id) => id !== user.id)) {
        return forbiddenResponse("Field roles may only assign visits to themselves");
      }
    } else {
      const fieldDenied = forbiddenForFieldRole(user.role);
      if (fieldDenied) return fieldDenied;
    }

    if (!effectiveTitle || !startAt || !endAt || !effectiveDivision) {
      return badRequestResponse("title, startAt, endAt, and division are required");
    }

    if (crewId && requestedAssigneeIds.length) {
      return badRequestResponse("Assign either a crew or individual technicians, not both");
    }

    const effectiveAssigneeIds = isFieldRole(user.role) ? [user.id] : requestedAssigneeIds;
    const effectiveAssignee = effectiveAssigneeIds[0] ?? null;
    const nextStatus =
      body.status === VisitStatus.UNSCHEDULED ? VisitStatus.UNSCHEDULED : VisitStatus.SCHEDULED;

    const property = propertyId ? await prisma.customerProperty.findFirst({
      where: { id: String(propertyId), companyId: user.companyId },
      select: { customerId: true, address: true, city: true, state: true, zip: true },
    }) : null;
    if (propertyId && (!property || property.customerId !== customerId)) {
      return badRequestResponse("Select a property belonging to this customer.");
    }
    const zipForArea = property?.zip ?? (zip ? String(zip) : null);

    // Service area is derived from the job/property zip when possible — never required.
    let resolvedServiceAreaId: string | null = null;
    if (zipForArea) {
      const area = await resolveServiceAreaByZip(user.companyId, zipForArea);
      resolvedServiceAreaId = area?.id ?? null;
    }
    if (!resolvedServiceAreaId && serviceAreaId) {
      resolvedServiceAreaId = String(serviceAreaId);
    }

    if (customerId) {
      const block = await getCustomerServiceBlock(user.companyId, customerId);
      if (block) return badRequestResponse(block);
    }

    const assignmentError = validateScheduledVisitAssignment(
      nextStatus,
      effectiveAssignee,
      isFieldRole(user.role) ? null : crewId
    );
    if (assignmentError) return badRequestResponse(assignmentError);

    const jobStart = new Date(startAt);
    const jobEnd = new Date(endAt);
    if (!Number.isFinite(jobStart.getTime()) || !Number.isFinite(jobEnd.getTime()) || jobEnd <= jobStart) return badRequestResponse("Invalid visit times");
    const crewAssigneeIds = crewId
      ? await resolveCrewAssignmentUserIds(user.companyId, String(crewId))
      : null;
    if (crewId && crewAssigneeIds === null) return badRequestResponse("Crew not found");
    const availabilityAssigneeIds = crewId ? crewAssigneeIds ?? [] : effectiveAssigneeIds;
    const availabilityChecks = await Promise.all(
      requiresTechnicianAssignment(nextStatus)
        ? availabilityAssigneeIds.map((employeeId) =>
            validateAssignmentUpdate(user.companyId, employeeId, jobStart, jobEnd)
          )
        : []
    );
    const assignmentErrorMessage = availabilityChecks.find((result) => result.error)?.error;
    if (assignmentErrorMessage) return badRequestResponse(assignmentErrorMessage);
    const assignmentWarnings = availabilityChecks
      .map((result) => result.warning)
      .filter((warning): warning is string => Boolean(warning));
    const assignmentWarning = assignmentWarnings.length ? assignmentWarnings.join(" ") : null;

    const isCallback = Boolean(body.isCallback);
    const rawTags = Array.isArray(tags) ? tags : [];
    const visitTags = syncCallbackTag(rawTags, isCallback);

    const visit = await prisma.visit.create({
      data: {
        companyId: user.companyId,
        title: String(effectiveTitle),
        startAt: new Date(startAt),
        endAt: new Date(endAt),
        division: effectiveDivision as Division,
        serviceAreaId: resolvedServiceAreaId,
        assignedUserId: effectiveAssignee ?? null,
        additionalAssignees: effectiveAssigneeIds.length > 1
          ? {
              create: effectiveAssigneeIds.slice(1).map((userId) => ({ userId })),
            }
          : undefined,
        crewId: isFieldRole(user.role) ? null : crewId ?? null,
        createdByUserId: user.id,
        customerId: customerId ?? null,
        propertyId: propertyId ?? null,
        tags: visitTags,
        isCallback,
        address: property?.address ?? address ?? null,
        city: property?.city ?? city ?? null,
        state: property?.state ?? state ?? null,
        zip: property?.zip ?? zip ?? null,
        status: nextStatus,
        callSessionId: callSessionId ?? null,
      },
      include: jobInclude,
    });

    await syncVisitChecklists(visit.id, user.companyId);

    await writeStaffAuditLog({
      companyId: user.companyId,
      actorId: user.id,
      entityType: "Visit",
      entityId: visit.id,
      action: "create",
      after: { title: visit.title, assignedUserIds: effectiveAssigneeIds },
      visitId: visit.id,
      customerId: visit.customerId,
    });

    if (callSessionId) {
      const { linkVisitToCallSession } = await import("@/lib/voice/call-conversion");
      void linkVisitToCallSession({
        companyId: user.companyId,
        callSessionId: String(callSessionId),
        visitId: visit.id,
        answeredByUserId: user.id,
        markBooked: true,
      }).catch(() => {});
    } else if (visit.customerId) {
      // Any appointment booked ~around a call with same customer → count as booked.
      const { linkVisitToNearbyCalls } = await import("@/lib/voice/call-conversion");
      const customer = await prisma.customer.findFirst({
        where: { id: visit.customerId, companyId: user.companyId },
        select: { phone: true },
      });
      void linkVisitToNearbyCalls({
        companyId: user.companyId,
        visitId: visit.id,
        customerId: visit.customerId,
        phone: customer?.phone,
        aroundDate: new Date(),
        windowMinutes: 15,
        answeredByUserId: user.id,
      }).catch(() => {});
    }

    if (visit.customerId && nextStatus !== VisitStatus.UNSCHEDULED) {
      if (body.notifyCustomer !== false) {
        void onVisitTimeChanged({
          visitId: visit.id,
          companyId: user.companyId,
          isInitialSchedule: true,
        }).catch(() => {});
      }

      const { onReferralVisitBooked } = await import("@/lib/referrals/conversion");
      void onReferralVisitBooked({
        companyId: user.companyId,
        customerId: visit.customerId,
        visitId: visit.id,
      }).catch(() => {});
    }

    return NextResponse.json(
      { ...serializeJob(visit), warning: assignmentWarning },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    return NextResponse.json({ error: "Failed to create visit" }, { status: 500 });
  }
}
