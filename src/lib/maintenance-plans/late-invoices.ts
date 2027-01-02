import { InvoiceStatus } from "@prisma/client";
import { ACTIVE_MAINTENANCE_ENROLLMENT_STATUSES } from "@/lib/company/features";
import { zonedDateInputValue, resolveCompanyTimezone } from "@/lib/datetime/zoned";
import { prisma } from "@/lib/prisma";
import { nextInvoiceNumber } from "@/lib/visits/queries";
import { toNumber } from "@/lib/visits/totals";
import { createPublicCapability } from "@/lib/security/public-capability";

/** Explicit billing reconciliation only. Never called from a list or search. */
export async function pendingPlanDrafts(companyId: string, id?: string) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } });
  // Billing dates are stored as calendar labels at UTC midnight.
  const today = new Date(zonedDateInputValue(new Date(), resolveCompanyTimezone(company.timezone)) + "T00:00:00Z");
  const periods = await prisma.maintenancePlanBillingPeriod.findMany({
    where: {
      ...(id ? { id } : {}),
      OR: [{ status: "FAILED" }, { status: { in: ["PENDING", "DUE"] }, dueDate: { lt: today } }],
      amount: { gt: 0 },
      invoiceId: null, paidAt: null, stripeInvoiceId: null, stripePaymentIntentId: null,
      enrollment: {
        stripeSubscriptionId: null, companyId,
        status: { in: [...ACTIVE_MAINTENANCE_ENROLLMENT_STATUSES] },
      },
    },
    orderBy: [{ dueDate: "asc" }, { id: "asc" }],
    take: 50,
    include: {
      enrollment: {
        select: {
          customerId: true,
          customer: { select: {name: true} },
          template: { select: { name: true } },
        },
      },
    },
  });

  return periods;
}

export async function ensureLatePlanBillingInvoices(companyId: string, expected: { id: string; customerId: string; cents: number; dueDate: string }) {

  const late = (await pendingPlanDrafts(companyId, expected.id)).filter(period => period.id === expected.id &&
    period.enrollment.customerId === expected.customerId && period.amount.times(100).equals(expected.cents) &&
    period.dueDate.toISOString() === expected.dueDate);
  let created = 0;
  for (const period of late) {
    const amount = toNumber(period.amount);
    if (amount <= 0) continue;
    const planName = period.enrollment.template.name;
    const linked = await prisma.$transaction(async (tx) => {
      // Lock enrollment before claiming the period so a concurrent transfer cannot bill the old customer.
      await tx.$queryRaw`SELECT id FROM "PropertyMaintenancePlan" WHERE id = ${period.enrollmentId} AND "companyId" = ${companyId} FOR UPDATE`;
      const claim = await tx.maintenancePlanBillingPeriod.updateMany({
        where: {
          id: period.id, status: period.status, dueDate: period.dueDate, amount: period.amount,
          invoiceId: null, paidAt: null, stripeInvoiceId: null, stripePaymentIntentId: null,
          enrollment: { companyId, customerId: period.enrollment.customerId, stripeSubscriptionId: null,
            status: { in: [...ACTIVE_MAINTENANCE_ENROLLMENT_STATUSES] } },
        },
        data: { status: period.status },
      });
      if (!claim.count) return false;
      const invoiceNumber = await nextInvoiceNumber(companyId, tx);
      const invoice = await tx.invoice.create({
        data: {
          ...createPublicCapability(),
          companyId,
          customerId: period.enrollment.customerId,
          invoiceNumber,
          status: InvoiceStatus.DRAFT,
          subtotal: amount,
          total: amount,
          lineItems: {
            create: [
              {
                name: `${planName} (past due)`,
                description: "Maintenance plan payment",
                quantity: 1,
                unitPrice: amount,
                total: amount,
              },
            ],
          },
        },
      });

      await tx.maintenancePlanBillingPeriod.update({
        where: { id: period.id },
        data: { invoiceId: invoice.id },
      });
      return true;
    });
    if (linked) created++;
  }

  return { created };
}
