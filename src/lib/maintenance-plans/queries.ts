import { pageWindow } from "@/lib/list-page";
import type { EnrollmentStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ACTIVE_MAINTENANCE_ENROLLMENT_STATUSES } from "@/lib/company/features";
import { toNumber } from "@/lib/visits/totals";
import {
  computeEnrollmentEndDate,
  computeNextBillingDate,
  computePeriodAmount,
  monthlyRecurringAmount,
} from "./billing";
import { generatePlanVisitRows, planIncludesWinterization } from "./visits";
import type {
  BillingPeriodDTO,
  DashboardDTO,
  EnrollmentDTO,
  MaintenancePlanTemplateDTO,
  PlanVisitDTO,
} from "./types";

const templateInclude = {
  visitTemplates: { orderBy: { sortOrder: "asc" as const } },
  addons: { orderBy: { sortOrder: "asc" as const } },
  discounts: true,
  _count: { select: { enrollments: true } },
} satisfies Prisma.MaintenancePlanTemplateInclude;

const enrollmentInclude = {
  customer: { select: { id: true, name: true, phone: true, email: true, doNotService: true } },
  property: { select: { id: true, name: true, address: true } },
  template: {
    select: {
      id: true,
      name: true,
      durationYears:true,termsText:true,
      basePrice: true,
      cancellationFeeType: true,
      cancellationFeeAmount: true,
      addons: { orderBy: { sortOrder: "asc" as const } },
    },
  },
  planVisits: {
    orderBy: [{ dueYear: "asc" as const }, { dueMonth: "asc" as const }],
    include: {
      visitTemplate: true,
      visit: { select: { id: true, title: true, startAt: true } },
    },
  },
  billingPeriods: { orderBy: { dueDate: "asc" as const } },
} satisfies Prisma.MaintenancePlanEnrollmentInclude;

function serializeVisitTemplate(t: {
  id: string;
  name: string;
  season: MaintenancePlanTemplateDTO["visitTemplates"][0]["season"];
  defaultMonth: number;
  visitTitle: string;
  description: string | null;
  estimatedMinutes: number;
  sortOrder: number;
}) {
  return {
    id: t.id,
    name: t.name,
    season: t.season,
    defaultMonth: t.defaultMonth,
    visitTitle: t.visitTitle,
    description: t.description,
    estimatedMinutes: t.estimatedMinutes,
    sortOrder: t.sortOrder,
  };
}

export function serializeTemplate(
  t: Prisma.MaintenancePlanTemplateGetPayload<{ include: typeof templateInclude }>
): MaintenancePlanTemplateDTO {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    includedZones:t.includedZones,extraZonePrice:Number(t.extraZonePrice),saleCommission:Number(t.saleCommission),
    termsText: t.termsText,
    termsHtml: t.termsHtml,
    basePrice: toNumber(t.basePrice),
    active: t.active,
    durationType: t.durationType,
    durationYears: t.durationYears,
    allowedBillingFrequencies: t.allowedBillingFrequencies,
    autoRenewDefault: t.autoRenewDefault,
    cancellationFeeType: t.cancellationFeeType,
    cancellationFeeAmount: t.cancellationFeeAmount != null ? toNumber(t.cancellationFeeAmount) : null,
    cancellationNoticeDays: t.cancellationNoticeDays,
    benefits: t.benefits,
    stripeProductId: t.stripeProductId,
    visitTemplates: t.visitTemplates.map(serializeVisitTemplate),
    addons: t.addons.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      price: toNumber(a.price),
      active: a.active,
      sortOrder: a.sortOrder,
    })),
    discounts: t.discounts.map((d) => ({
      id: d.id,
      label: d.label,
      type: d.type,
      amount: toNumber(d.amount),
      appliesTo: d.appliesTo,
    })),
    enrollmentCount: t._count.enrollments,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

export function serializeEnrollment(
  e: Prisma.MaintenancePlanEnrollmentGetPayload<{ include: typeof enrollmentInclude }>
): EnrollmentDTO {
  const addonById = new Map(e.template.addons.map((a) => [a.id, a]));
  const selectedAddons = e.selectedAddonIds
    .map((id) => addonById.get(id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a))
    .map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      price: toNumber(a.price),
      active: a.active,
      sortOrder: a.sortOrder,
    }));

  return {
    fieldCheckout: !!e.fieldCheckoutKey,
    id: e.id,agreementSigner:e.agreementSigner,paymentAmount:computePeriodAmount(Number(e.template.basePrice)+selectedAddons.reduce((s,a)=>s+a.price,0),e.billingFrequency,e.template.durationYears),agreementSignedAt:e.agreementSignedAt?.toISOString()??null,zoneCount:e.zoneCount,
    status: e.status,
    billingFrequency: e.billingFrequency,
    startDate: e.startDate.toISOString(),
    endDate: e.endDate?.toISOString() ?? null,
    nextBillingDate: e.nextBillingDate?.toISOString() ?? null,
    renewalDate: e.renewalDate?.toISOString() ?? null,
    autoRenew: e.autoRenew,
    acceptedAt: e.acceptedAt?.toISOString() ?? null,
    cancelledAt: e.cancelledAt?.toISOString() ?? null,
    cancellationReason: e.cancellationReason,
    selectedAddonIds: e.selectedAddonIds,
    selectedAddons,
    cancellationFeeCharged:
      e.cancellationFeeCharged != null ? toNumber(e.cancellationFeeCharged) : null,
    customer: e.customer,
    property: e.property,
    template: {
      id: e.template.id,
      name: e.template.name,
      durationYears:e.template.durationYears,termsText:e.template.termsText,
      basePrice: toNumber(e.template.basePrice),
      cancellationFeeType: e.template.cancellationFeeType,
      cancellationFeeAmount:
        e.template.cancellationFeeAmount != null
          ? toNumber(e.template.cancellationFeeAmount)
          : null,
    },
    planVisits: e.planVisits.map(
      (pv): PlanVisitDTO => ({
        id: pv.id,
        dueYear: pv.dueYear,
        dueMonth: pv.dueMonth,
        status: pv.status,
        completedAt: pv.completedAt?.toISOString() ?? null,
        visitTemplate: pv.visitTemplate ? serializeVisitTemplate(pv.visitTemplate) : null,
        visit: pv.visit
          ? { id: pv.visit.id, title: pv.visit.title, startAt: pv.visit.startAt.toISOString() }
          : null,
      })
    ),
    billingPeriods: e.billingPeriods.map(
      (bp): BillingPeriodDTO => ({
        id: bp.id,
        periodStart: bp.periodStart.toISOString(),
        periodEnd: bp.periodEnd.toISOString(),
        amount: toNumber(bp.amount),
        status: bp.status,
        dueDate: bp.dueDate.toISOString(),
        paidAt: bp.paidAt?.toISOString() ?? null,
        invoiceId: bp.invoiceId,
      })
    ),
  };
}

export async function listTemplates(companyId: string) {
  const rows = await prisma.maintenancePlanTemplate.findMany({
    where: { companyId,sourceOptionId:null },
    orderBy: { name: "asc" },
    include: templateInclude,
  });
  const counts = await prisma.$queryRaw<{ id: string; count: bigint }[]>`
    SELECT COALESCE(t."sourceOptionId", t.id) AS id, COUNT(*) AS count
    FROM "PropertyMaintenancePlan" e JOIN "MaintenancePlan" t ON e."templateId" = t.id
    WHERE e."companyId" = ${companyId} AND t."companyId" = ${companyId}
    GROUP BY COALESCE(t."sourceOptionId", t.id)`;
  const enrollmentCounts = new Map(counts.map(row => [row.id, Number(row.count)]));
  return rows.map(row => ({ ...serializeTemplate(row), enrollmentCount: enrollmentCounts.get(row.id) ?? 0 }));
}

export async function getTemplate(companyId: string, id: string) {
  const row = await prisma.maintenancePlanTemplate.findFirst({
    where: { id, companyId,sourceOptionId:null },
    include: templateInclude,
  });
  return row ? serializeTemplate(row) : null;
}

export async function getEnrollment(companyId: string, id: string) {
  const row = await prisma.maintenancePlanEnrollment.findFirst({
    where: { id, companyId },
    include: enrollmentInclude,
  });
  return row ? serializeEnrollment(row) : null;
}

export async function listEnrollments(
  companyId: string,
  filters?: { page?: number; customerId?: string; propertyId?: string; status?: string }
) {
  const where: Prisma.MaintenancePlanEnrollmentWhereInput = { companyId };
  if (filters?.customerId) where.customerId = filters.customerId;
  if (filters?.propertyId) where.propertyId = filters.propertyId;
  if (filters?.status) where.status = filters.status as EnrollmentStatus;

  const items = await prisma.maintenancePlanEnrollment.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...pageWindow(filters?.page, undefined),
    include: enrollmentInclude,
  });
  const rows = items.map(serializeEnrollment);
  return { rows, total: filters?.page ? await prisma.maintenancePlanEnrollment.count({ where }) : rows.length };
}

export type FieldPayment = {
  checkoutId: string; subscriptionId: string | null; invoiceId: string | null;
  paymentIntentId: string | null; paymentMethodId: string | null;
  startedAt: Date; periodEnd: Date; cents: number;
};

export async function activateEnrollment(companyId: string, enrollmentId: string, payment?: FieldPayment) {
  const enrollment = await prisma.maintenancePlanEnrollment.findFirst({
    where: { id: enrollmentId, companyId },
    include: {
      template: {
        include: {
          visitTemplates: { orderBy: { sortOrder: "asc" } },
          addons: { select: { id: true, name: true,price:true } },
        },
      },
      property: { select: { address: true, city: true, state: true, zip: true } },
    },
  });
  if (!enrollment) return null;

  if (enrollment.fieldCheckoutKey && (!payment || payment.checkoutId !== enrollment.fieldCheckoutId))
    throw new Error("Field checkout required");
  const startDate = payment?.startedAt ?? enrollment.startDate;
  const endDate = computeEnrollmentEndDate(
    startDate,
    enrollment.template.durationType,
    enrollment.template.durationYears,
    enrollment.billingFrequency
  );
  const nextBillingDate = payment
    ? (payment.subscriptionId ? payment.periodEnd : null)
    : computeNextBillingDate(startDate, enrollment.billingFrequency);
  const planYear = startDate.getFullYear();
  const periodAmount = computePeriodAmount(
    toNumber(enrollment.template.basePrice)+enrollment.template.addons.filter(a=>enrollment.selectedAddonIds.includes(a.id)).reduce((sum,a)=>sum+Number(a.price),0),
    enrollment.billingFrequency,
    enrollment.template.durationYears
  );

  const visitRows = generatePlanVisitRows(enrollment.template.visitTemplates, planYear);

  if (payment && Math.round(periodAmount * 100) !== payment.cents) throw new Error("Payment amount mismatch");
  await prisma.$transaction(async tx => {
    await tx.maintenancePlanEnrollment.update({
      where: { id: enrollmentId, companyId, status: {in: ["DRAFT", "SENT"]}, updatedAt: enrollment.updatedAt },
      data: {
        status: "ACTIVE", acceptedAt: new Date(), startDate, endDate, nextBillingDate, renewalDate: endDate,
        stripeSubscriptionId: payment?.subscriptionId, stripePaymentMethodId: payment?.paymentMethodId,
      },
    });
    await tx.maintenancePlanVisit.createMany({data: visitRows.map(v => ({ enrollmentId, ...v }))});
    const period = await tx.maintenancePlanBillingPeriod.create({
      data: {
        enrollmentId, periodStart: startDate, periodEnd: payment?.periodEnd ?? nextBillingDate!,
        amount: periodAmount, status: "DUE", dueDate: startDate, stripeInvoiceId: payment?.invoiceId,
      },
    });
    if (payment) {
      const { recordMaintenanceInvoicePayment } = await import("./discounts");
      const receipt = await recordMaintenanceInvoicePayment({
        companyId, customerId: enrollment.customerId, enrollmentId, billingPeriodId: period.id,
        amount: payment.cents / 100, stripePaymentIntentId: payment.paymentIntentId,
      }, tx);
      if (!receipt) throw new Error("Could not record payment");
    }
  }, {timeout: 20000});

  if (
    planIncludesWinterization({
      visitTemplates: enrollment.template.visitTemplates,
      addons: enrollment.template.addons,
      selectedAddonIds: enrollment.selectedAddonIds,
    })
  ) {
    const { ensureCustomerOnWinterizationList } = await import("@/lib/winterization/create");
    await ensureCustomerOnWinterizationList(companyId, {
      customerId: enrollment.customerId,
      address: enrollment.property.address,
      city: enrollment.property.city,
      state: enrollment.property.state,
      zip: enrollment.property.zip,
      schedulingNotes: `Maintenance plan: ${enrollment.template.name}`,
    }).catch((err) => {
      console.error("Winterization list auto-add failed:", err);
    });
  }

  return getEnrollment(companyId, enrollmentId);
}

export async function getDashboard(companyId: string): Promise<DashboardDTO> {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);

  const [statusGroups, paidAllTime, paidThisMonth, paidLastMonth, activeEnrollments, unscheduledCount, dueBillingCount, templates] =
    await Promise.all([
      prisma.maintenancePlanEnrollment.groupBy({
        by: ["status"],
        where: { companyId },
        _count: true,
      }),
      prisma.maintenancePlanBillingPeriod.aggregate({
        where: { enrollment: { companyId }, status: "PAID" },
        _sum: { amount: true },
      }),
      prisma.maintenancePlanBillingPeriod.aggregate({
        where: {
          enrollment: { companyId },
          status: "PAID",
          paidAt: { gte: monthStart },
        },
        _sum: { amount: true },
      }),
      prisma.maintenancePlanBillingPeriod.aggregate({
        where: {
          enrollment: { companyId },
          status: "PAID",
          paidAt: { gte: lastMonthStart, lte: lastMonthEnd },
        },
        _sum: { amount: true },
      }),
      prisma.maintenancePlanEnrollment.findMany({
        where: { companyId, status: "ACTIVE" },
        include: { template: {include:{addons:true}} },
      }),
      prisma.maintenancePlanVisit.count({
        where: {
          enrollment: { companyId, status: "ACTIVE" },
          status: { in: ["UNSCHEDULED", "OVERDUE"] },
        },
      }),
      prisma.maintenancePlanBillingPeriod.count({
        where: {
          enrollment: { companyId, status: "ACTIVE" },
          status: { in: ["DUE", "FAILED"] },
        },
      }),
      prisma.maintenancePlanTemplate.findMany({
        where: { companyId, sourceOptionId:null },
        select: { id: true, name: true, basePrice: true, active: true },
        orderBy: { name: "asc" },
      }),
    ]);

  const mrr = activeEnrollments.reduce((sum, e) => {
    return (
      sum +
      monthlyRecurringAmount(
        toNumber(e.template.basePrice)+e.template.addons.filter(a=>e.selectedAddonIds.includes(a.id)).reduce((s,a)=>s+Number(a.price),0),
        e.billingFrequency,
        e.template.durationYears
      )
    );
  }, 0);

  const thisMonth = toNumber(paidThisMonth._sum.amount);
  const lastMonth = toNumber(paidLastMonth._sum.amount);
  const trend =
    lastMonth > 0 ? Math.round(((thisMonth - lastMonth) / lastMonth) * 10000) / 100 : null;

  const monthLabels = Array.from({ length: 4 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (3 - i), 1);
    return d.toLocaleString("en-US", { month: "long" });
  });

  return {
    summary: {
      totalEnrollments: statusGroups.reduce((s, g) => s + g._count, 0),
      revenueAllTime: toNumber(paidAllTime._sum.amount),
      statuses: statusGroups.map((g) => ({ status: g.status, count: g._count })),
    },
    recurringRevenue: monthLabels.map((month) => ({ month, amount: mrr })),
    revenueCollectedThisMonth: thisMonth,
    revenueTrendPercent: trend,
    unscheduledVisitCount: unscheduledCount,
    dueBillingCount: dueBillingCount,
    templates: templates.map((t) => ({
      activeCustomers:new Set(activeEnrollments.filter(e=>(e.template.sourceOptionId??e.templateId)===t.id).map(e=>e.customerId)).size,
      id: t.id,
      name: t.name,
      basePrice: toNumber(t.basePrice),
      active: t.active,
    })),
  };
}

export async function getMaintenancePlanRevenueSummary(companyId: string) {
  const enrollments = await prisma.maintenancePlanEnrollment.findMany({
    where: {
      companyId,
      status: { in: [...ACTIVE_MAINTENANCE_ENROLLMENT_STATUSES] as EnrollmentStatus[] },
    },
    select: {
      id: true,
      customerId: true,
      billingFrequency: true,
      selectedAddonIds: true,
      status: true,
      template: {
        select: {
          id: true,
          name: true,sourceOptionId:true,
          basePrice: true,
          durationYears: true,
          addons: { select: { id: true, price: true } },
        },
      },
    },
  });

  const byTemplate = new Map<
    string,
    { templateId: string; templateName: string; enrollments: number; accounts: Set<string>; mrr: number }
  >();

  let mrr = 0;
  const accountIds = new Set<string>();

  for (const enrollment of enrollments) {
    const addonTotal = enrollment.template.addons
      .filter((addon) => enrollment.selectedAddonIds.includes(addon.id))
      .reduce((sum, addon) => sum + toNumber(addon.price), 0);
    const monthly = monthlyRecurringAmount(
      toNumber(enrollment.template.basePrice) + addonTotal,
      enrollment.billingFrequency,
      enrollment.template.durationYears
    );
    mrr += monthly;
    accountIds.add(enrollment.customerId);

    const key = enrollment.template.sourceOptionId??enrollment.template.id;
    const row = byTemplate.get(key) ?? {
      templateId: key,
      templateName: enrollment.template.name,
      enrollments: 0,
      accounts: new Set<string>(),
      mrr: 0,
    };
    row.enrollments += 1;
    row.accounts.add(enrollment.customerId);
    row.mrr += monthly;
    byTemplate.set(key, row);
  }

  const round = (value: number) => Math.round(value * 100) / 100;

  return {
    mrr: round(mrr),
    arr: round(mrr * 12),
    activeEnrollments: enrollments.length,
    accountsOnPlan: accountIds.size,
    byPlan: [...byTemplate.values()]
      .map((row) => ({
        templateId: row.templateId,
        templateName: row.templateName,
        enrollments: row.enrollments,
        accounts: row.accounts.size,
        mrr: round(row.mrr),
        arr: round(row.mrr * 12),
      }))
      .sort((a, b) => b.mrr - a.mrr),
    definitions: {
      mrr: "Monthly recurring revenue from active, pending-renewal, renewed, and expiring-soon enrollments (plan price + selected addons, normalized to a monthly amount).",
      arr: "MRR × 12.",
      accountsOnPlan: "Distinct customers with at least one of those enrollments.",
      activeEnrollments: "Count of plan enrollments in those statuses (a customer can have more than one).",
    },
  };
}

export async function listDueBilling(companyId: string) {
  const rows = await prisma.maintenancePlanBillingPeriod.findMany({
    where: {
      enrollment: { companyId },
      status: { in: ["DUE", "FAILED"] },
    },
    orderBy: { dueDate: "asc" },
    include: {
      enrollment: {
        include: {
          customer: { select: { id: true, name: true, phone: true, doNotService: true } },
          template: { select: { name: true } },
        },
      },
    },
    take: 50,
  });

  return rows.map((r) => ({
    id: r.id,
    enrollmentId: r.enrollmentId,
    customerId: r.enrollment.customer.id,
    customer: r.enrollment.customer.name,
    customerDoNotService: r.enrollment.customer.doNotService,
    phone: r.enrollment.customer.phone,
    planName: r.enrollment.template.name,
    dueDate: r.dueDate.toISOString(),
    status: r.status,
    amount: toNumber(r.amount),
  }));
}

export async function listUnscheduledVisits(companyId: string) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  await prisma.maintenancePlanVisit.updateMany({
    where: {
      enrollment: { companyId, status: "ACTIVE" },
      status: "UNSCHEDULED",
      OR: [{ dueYear: { lt: year } }, { dueYear: year, dueMonth: { lt: month } }],
    },
    data: { status: "OVERDUE" },
  });

  const rows = await prisma.maintenancePlanVisit.findMany({
    where: {
      enrollment: { companyId, status: "ACTIVE" },
      status: { in: ["UNSCHEDULED", "OVERDUE"] },
    },
    orderBy: [{ dueYear: "asc" }, { dueMonth: "asc" }],
    include: {
      visitTemplate: true,
      enrollment: {
        include: {
          customer: { select: { id: true, name: true, doNotService: true } },
          property: { select: { id: true, name: true, address: true, zip: true } },
        },
      },
    },
    take: 50,
  });

  return rows.map((r) => ({
    id: r.id,
    enrollmentId: r.enrollmentId,
    customerId: r.enrollment.customer.id,
    customer: r.enrollment.customer.name,
    customerDoNotService: r.enrollment.customer.doNotService,
    property: r.enrollment.property.name,
    visitTitle: r.visitTemplate?.visitTitle ?? "Maintenance visit",
    dueMonth: r.dueMonth,
    dueYear: r.dueYear,
    status: r.status,
    zip: r.enrollment.property.zip,
  }));
}
