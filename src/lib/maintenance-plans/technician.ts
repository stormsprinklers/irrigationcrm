import { getUserCrewIds, serviceVisitWhere, type FieldAccessUser } from "@/lib/field/access";
import { prisma } from "@/lib/prisma";
import { requireCompanyMaintenancePlans } from "./feature";
import type { EnrollmentDTO } from "./types";

// Limit cached customer plans to the same service window as the field inbox.
export async function technicianPlanExpiry(user: FieldAccessUser, customerId: string | null,
  now = new Date(), db = prisma, crews = getUserCrewIds) {
  if (user.role !== "TECH" || !customerId) return null;
  const visits = await db.visit.findMany({
    where: { ...serviceVisitWhere(user, await crews(user.companyId, user.id), now), customerId },
    select: { startAt: true, endAt: true, status: true },
  });
  const until = visits.reduce((latest, visit) => {
    const expires = ["COMPLETED", "IN_PROGRESS", "PAUSED"].includes(visit.status)
      ? visit.startAt.getTime() + 90 * 86_400_000 : visit.endAt.getTime();
    return Math.max(latest, expires);
  }, 0);
  return until > now.getTime() ? until : null;
}

export async function technicianPlanAccess(user: FieldAccessUser, customerId: string | null) {
  await requireCompanyMaintenancePlans(user.companyId);
  return technicianPlanExpiry(user, customerId);
}

export function technicianEnrollment(e: EnrollmentDTO) {
  return {
    id: e.id, status: e.status, billingFrequency: e.billingFrequency, startDate: e.startDate,
    endDate: e.endDate, nextBillingDate: e.nextBillingDate, autoRenew: e.autoRenew,
    customer: { id: e.customer.id, name: e.customer.name }, property: e.property,
    template: { id: e.template.id, name: e.template.name, basePrice: e.template.basePrice },
    planVisits: e.planVisits?.map(({ id, dueMonth, dueYear, status, completedAt, visitTemplate }) =>
      ({ id, dueMonth, dueYear, status, completedAt, visitTemplate })),
  };
}
