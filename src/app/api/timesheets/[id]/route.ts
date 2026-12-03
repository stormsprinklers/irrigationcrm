import { NextRequest, NextResponse } from "next/server";
import {
  badRequestResponse,
  forbiddenResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { writeStaffAuditLog } from "@/lib/audit/staff-audit";
import { prisma } from "@/lib/prisma";
import { findOverlappingTimeClockEntry, lockEmployeeTimeClock } from "@/lib/timesheets/clock";
import { validateTimesheetCorrection } from "@/lib/timesheets/edit";
import { canEditTimesheets } from "@/lib/timesheets/permissions";
import { toTimesheetEntryRow } from "@/lib/timesheets/queries";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    if (!canEditTimesheets(user.role)) return forbiddenResponse();

    const { id } = await params;
    const target = await prisma.timeClockEntry.findFirst({
      where: { id, companyId: user.companyId },
      select: { userId: true },
    });
    if (!target) return NextResponse.json({ error: "Timesheet entry not found" }, { status: 404 });

    const body = (await request.json().catch(() => ({}))) as {
      clockInAt?: string;
      clockOutAt?: string | null;
      reason?: string;
    };
    if (typeof body.clockInAt !== "string" || !body.clockInAt.trim()) {
      return badRequestResponse("Clock-in time is required");
    }
    if (
      body.clockOutAt === undefined ||
      (body.clockOutAt !== null && typeof body.clockOutAt !== "string")
    ) {
      return badRequestResponse("Clock-out time must be a date or explicitly left blank");
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!reason) return badRequestResponse("Enter a reason for this correction");
    if (reason.length > 500) return badRequestResponse("Correction reason is too long");

    const clockInAt = new Date(body.clockInAt);
    const clockOutAt = body.clockOutAt ? new Date(body.clockOutAt) : null;
    const validationError = validateTimesheetCorrection(clockInAt, clockOutAt);
    if (validationError) return badRequestResponse(validationError);

    const result = await prisma.$transaction(async (tx) => {
      await lockEmployeeTimeClock(tx, target.userId);
      const existing = await tx.timeClockEntry.findFirst({
        where: { id, companyId: user.companyId, userId: target.userId },
        include: { user: { select: { name: true } } },
      });
      if (!existing) return { status: "not-found" } as const;

      const overlap = await findOverlappingTimeClockEntry(
        tx, user.companyId, existing.userId, clockInAt, clockOutAt, existing.id
      );
      if (overlap) return { status: "overlap" } as const;

      const updated = await tx.timeClockEntry.update({
        where: { id: existing.id },
        data: { clockInAt, clockOutAt },
      });
      return { status: "updated", existing, updated } as const;
    });
    if (result.status === "not-found") {
      return NextResponse.json({ error: "Timesheet entry not found" }, { status: 404 });
    }
    if (result.status === "overlap") {
      return NextResponse.json(
        { error: "This correction overlaps another shift for this employee" },
        { status: 409 }
      );
    }

    const { existing, updated } = result;

    await writeStaffAuditLog({
      companyId: user.companyId,
      actorId: user.id,
      entityType: "TimeClockEntry",
      entityId: existing.id,
      action: "CORRECT",
      field: "clockInAt,clockOutAt",
      before: {
        clockInAt: existing.clockInAt.toISOString(),
        clockOutAt: existing.clockOutAt?.toISOString() ?? null,
      },
      after: {
        clockInAt: updated.clockInAt.toISOString(),
        clockOutAt: updated.clockOutAt?.toISOString() ?? null,
        reason,
      },
    });

    return NextResponse.json({
      entry: toTimesheetEntryRow(updated, existing.user.name),
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    console.error("Timesheet correction failed", error);
    return NextResponse.json({ error: "Failed to correct timesheet entry" }, { status: 500 });
  }
}
