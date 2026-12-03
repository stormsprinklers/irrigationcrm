import { NextRequest, NextResponse } from "next/server";
import { endOfDay, parseISO, startOfDay } from "date-fns";
import {
  badRequestResponse,
  forbiddenResponse,
  notFoundResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { findOverlappingTimeClockEntry, lockEmployeeTimeClock } from "@/lib/timesheets/clock";
import { validateTimesheetCorrection } from "@/lib/timesheets/edit";
import {
  canEditTimesheets,
  canViewAllTimesheets,
  canViewTimesheetPayPreview,
} from "@/lib/timesheets/permissions";
import { listTimesheetEntries, toTimesheetEntryRow } from "@/lib/timesheets/queries";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const fromParam = request.nextUrl.searchParams.get("from");
    const toParam = request.nextUrl.searchParams.get("to");
    const userIdParam = request.nextUrl.searchParams.get("userId");

    const from = fromParam && fromParam.includes("T")
      ? parseISO(fromParam)
      : startOfDay(fromParam ? parseISO(fromParam) : new Date());
    const to = toParam && toParam.includes("T")
      ? parseISO(toParam)
      : endOfDay(toParam ? parseISO(toParam) : new Date());

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      return badRequestResponse("Invalid date range");
    }

    let userId: string | undefined;
    if (canViewAllTimesheets(user.role)) {
      userId = userIdParam ?? undefined;
    } else {
      if (userIdParam && userIdParam !== user.id) {
        return forbiddenResponse();
      }
      userId = user.id;
    }

    const entries = await listTimesheetEntries(user.companyId, { from, to, userId });

    let employees: { id: string; name: string }[] | undefined;
    if (canViewAllTimesheets(user.role)) {
      employees = await prisma.user.findMany({
        where: { companyId: user.companyId, status: "ACTIVE", systemKind: null },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });
    }

    return NextResponse.json({
      entries,
      from: from.toISOString(),
      to: to.toISOString(),
      canViewAll: canViewAllTimesheets(user.role),
      canEdit: canEditTimesheets(user.role),
      canViewPayPreview: canViewTimesheetPayPreview(user.role),
      employees,
    });
  } catch {
    return unauthorizedResponse();
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    if (!canEditTimesheets(user.role)) return forbiddenResponse();

    const body = (await request.json().catch(() => null)) as {
      userId?: unknown;
      clockInAt?: unknown;
      clockOutAt?: unknown;
      reason?: unknown;
    } | null;
    const employeeId = typeof body?.userId === "string" ? body.userId.trim() : "";
    if (!employeeId) return badRequestResponse("Select an employee");
    if (typeof body?.clockInAt !== "string" || !body.clockInAt.trim()) {
      return badRequestResponse("Clock-in time is required");
    }
    if (body.clockOutAt !== null && typeof body.clockOutAt !== "string") {
      return badRequestResponse("Clock-out time must be a date or explicitly left blank");
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!reason) return badRequestResponse("Enter a reason for adding this entry");
    if (reason.length > 500) return badRequestResponse("Entry reason is too long");

    const clockInAt = new Date(body.clockInAt);
    const clockOutAt = body.clockOutAt === null ? null : new Date(body.clockOutAt);
    const validationError = validateTimesheetCorrection(clockInAt, clockOutAt);
    if (validationError) return badRequestResponse(validationError);

    const result = await prisma.$transaction(async (tx) => {
      const employee = await tx.user.findFirst({
        where: { id: employeeId, companyId: user.companyId, status: "ACTIVE", systemKind: null },
        select: { id: true, name: true },
      });
      if (!employee) return { status: "not-found" } as const;

      await lockEmployeeTimeClock(tx, employee.id);
      const overlap = await findOverlappingTimeClockEntry(
        tx, user.companyId, employee.id, clockInAt, clockOutAt
      );
      if (overlap) return { status: "overlap" } as const;

      const entry = await tx.timeClockEntry.create({
        data: { companyId: user.companyId, userId: employee.id, clockInAt, clockOutAt },
      });
      const row = toTimesheetEntryRow(entry, employee.name);
      await tx.staffAuditLog.create({
        data: {
          companyId: user.companyId,
          actorId: user.id,
          entityType: "TimeClockEntry",
          entityId: entry.id,
          action: "CREATE",
          after: { userId: row.userId, clockInAt: row.clockInAt, clockOutAt: row.clockOutAt, reason },
        },
      });
      return { status: "created", entry: row } as const;
    });

    if (result.status === "not-found") return notFoundResponse("Active employee not found");
    if (result.status === "overlap") {
      return NextResponse.json(
        { error: "This entry overlaps another shift for this employee" },
        { status: 409 }
      );
    }
    return NextResponse.json({ entry: result.entry }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    console.error("Timesheet entry creation failed", error);
    return NextResponse.json({ error: "Failed to add timesheet entry" }, { status: 500 });
  }
}
