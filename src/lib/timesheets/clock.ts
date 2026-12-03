import type { PayPeriodType, Prisma, TimeClockEntry } from "@prisma/client";
import {
  addDays,
  endOfDay,
  endOfMonth,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { prisma } from "@/lib/prisma";

export function computeEntryDurationMs(
  entry: Pick<TimeClockEntry, "clockInAt" | "clockOutAt">,
  now = new Date()
) {
  const end = entry.clockOutAt ?? now;
  return Math.max(0, end.getTime() - entry.clockInAt.getTime());
}

export function computeEntryDurationHours(
  entry: Pick<TimeClockEntry, "clockInAt" | "clockOutAt">,
  now = new Date()
) {
  return computeEntryDurationMs(entry, now) / 3600000;
}

export async function getOpenClockEntry(userId: string) {
  return prisma.timeClockEntry.findFirst({
    where: { userId, clockOutAt: null },
    orderBy: { clockInAt: "desc" },
  });
}

// Serialize writes for one employee so a second writer sees the first shift before checking for overlaps.
export async function lockEmployeeTimeClock(tx: Prisma.TransactionClient, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`time-clock:${userId}`}))`;
}

export function findOverlappingTimeClockEntry(
  tx: Prisma.TransactionClient,
  companyId: string,
  userId: string,
  clockInAt: Date,
  clockOutAt: Date | null,
  excludeId?: string
) {
  return tx.timeClockEntry.findFirst({
    where: {
      companyId,
      userId,
      ...(excludeId ? { id: { not: excludeId } } : {}),
      ...(clockOutAt ? { clockInAt: { lt: clockOutAt } } : {}),
      OR: [{ clockOutAt: null }, { clockOutAt: { gt: clockInAt } }],
    },
    select: { id: true, clockOutAt: true },
  });
}

export async function clockIn(userId: string, companyId: string) {
  return prisma.$transaction(async (tx) => {
    await lockEmployeeTimeClock(tx, userId);
    const clockInAt = new Date();
    const overlap = await findOverlappingTimeClockEntry(tx, companyId, userId, clockInAt, null);
    if (overlap) {
      throw new Error(overlap.clockOutAt ? "A timesheet entry overlaps the current time" : "Already clocked in");
    }
    return tx.timeClockEntry.create({ data: { userId, companyId, clockInAt } });
  });
}

export async function clockOut(userId: string) {
  return prisma.$transaction(async (tx) => {
    await lockEmployeeTimeClock(tx, userId);
    const open = await tx.timeClockEntry.findFirst({
      where: { userId, clockOutAt: null },
      orderBy: { clockInAt: "desc" },
    });
    if (!open) throw new Error("Not clocked in");
    return tx.timeClockEntry.update({
      where: { id: open.id },
      data: { clockOutAt: new Date() },
    });
  });
}

type PayPeriodCompany = {
  payPeriodType: PayPeriodType;
  payPeriodAnchorDate: Date | null;
};

export function getPayPeriodBounds(company: PayPeriodCompany, date = new Date()) {
  const type = company.payPeriodType;

  if (type === "MONTHLY") {
    return { start: startOfMonth(date), end: endOfMonth(date) };
  }

  if (type === "WEEKLY") {
    const start = startOfWeek(date, { weekStartsOn: 0 });
    return { start, end: endOfDay(addDays(start, 6)) };
  }

  const anchor = company.payPeriodAnchorDate ?? new Date("2025-01-01");
  const anchorStart = startOfDay(anchor);
  const daysSince = Math.floor(
    (startOfDay(date).getTime() - anchorStart.getTime()) / 86400000
  );
  const periodIndex = Math.floor(daysSince / 14);
  const start = addDays(anchorStart, periodIndex * 14);
  return { start, end: endOfDay(addDays(start, 13)) };
}

export async function getTodayClockSummary(userId: string) {
  const todayStart = startOfDay(new Date());
  const todayEnd = endOfDay(new Date());
  const entries = await prisma.timeClockEntry.findMany({
    where: {
      userId,
      clockInAt: { gte: todayStart, lte: todayEnd },
    },
    orderBy: { clockInAt: "asc" },
  });

  const totalMs = entries.reduce(
    (sum, entry) => sum + computeEntryDurationMs(entry),
    0
  );

  return { entries, totalHours: totalMs / 3600000 };
}
