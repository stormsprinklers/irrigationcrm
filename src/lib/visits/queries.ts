import { pageWindow } from "@/lib/list-page";
import { holidayVisitPlan } from "@/lib/holiday-lighting/visit-plan";
import { expireEnRouteVisits } from "./en-route-timeout";
import { Division, Prisma, VisitStatus } from "@prisma/client";
import { formatVisitEtaPayload } from "@/lib/maps/eta";
import { prisma } from "@/lib/prisma";
import { isFieldRole } from "@/lib/employees";
import { getUserCrewIds } from "@/lib/field/access";
import { computeTotals, sumDiscounts, sumLineItems, toNumber } from "./totals";
import type { ScheduleFilters, VisitDTO } from "./types";
import { attachEstimateInvoicesForVisit } from "@/lib/estimates/attach-invoices-to-visit";
import {
  addressNeedsGoogleNormalization,
  formatAddressQuery,
  geocodeAddress,
  getGoogleMapsApiKey,
} from "@/lib/customers/maps";

export const visitInclude = {
  customer: {
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      address: true,
      city: true,
      state: true,
      zip: true,
      doNotService: true,
    },
  },
  property: {
    select: {
      id: true,
      name: true,
      address: true,
      city: true,
      state: true,
      zip: true,
      latitude: true,
      longitude: true,
      aerialImageUrl: true,
      propertyDiagramUrl: true,
      irrigationMapStatus: true,
    },
  },
  serviceArea: { select: { id: true, name: true, color: true } },
  assignedUser: { select: { id: true, name: true, color: true, photoUrl: true } },
  additionalAssignees: {
    include: {
      user: { select: { id: true, name: true, color: true, photoUrl: true } },
    },
    orderBy: { createdAt: "asc" as const },
  },
  crew: { select: { id: true, name: true, color: true } },
  lineItems: {
    orderBy: { sortOrder: "asc" as const },
    include: { priceBookItem: { select: { type: true, unit: true } } },
  },
  discounts: true,
  notes: {
    orderBy: { createdAt: "desc" as const },
    take: 3,
    select: { id: true, body: true, createdAt: true },
  },
} satisfies Prisma.VisitInclude;

export const visitDetailInclude = {
  ...visitInclude,
  timeEvents: { orderBy: { occurredAt: "asc" as const }, include: { user: { select: { id: true, name: true } } } },
  notes: {
    orderBy: { createdAt: "desc" as const },
    include: {
      author: { select: { id: true, name: true, photoUrl: true, color: true } },
      callLog: {
        select: {
          id: true,
          startedAt: true,
          durationSec: true,
          transcript: true,
          aiSummary: true,
          recordingUrl: true,
          user: { select: { id: true, name: true } },
          handledBy: { select: { id: true, name: true } },
          conversion: {
            select: { answeredBy: { select: { id: true, name: true } } },
          },
          session: {
            select: { assignedUser: { select: { id: true, name: true } } },
          },
        },
      },
    },
  },
  attachments: {
    orderBy: { createdAt: "desc" as const },
    include: { uploadedBy: { select: { id: true, name: true } } },
  },
  estimates: {
    orderBy: { createdAt: "desc" as const },
    select: {
      id: true,
      estimateNumber: true,
      status: true,
      total: true,
      createdAt: true,
      options: { select: { id: true, total: true } },
    },
  },
  invoices: {
    orderBy: { createdAt: "desc" as const },
    select: {
      id: true,
      invoiceNumber: true,
      status: true,
      total: true,
      paidAt: true,
      publicToken: true,
      createdAt: true,
      payments: { select: { amount: true, paidAt: true, refundedAt: true } },
    },
  },
} satisfies Prisma.VisitInclude;

type VisitPayload = Prisma.VisitGetPayload<{ include: typeof visitInclude }>;
type VisitProperty = NonNullable<VisitPayload["property"]>;
type AddressRecord = {
  id: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
};

type AddressRepairTarget = {
  key: string;
  kind: "visit" | "property" | "customer";
  record: AddressRecord;
  companyId: string;
};

function queueAddressRepair(
  targets: Map<string, AddressRepairTarget>,
  kind: AddressRepairTarget["kind"],
  record: AddressRecord | null,
  companyId: string
) {
  if (!record || !addressNeedsGoogleNormalization(record)) return;
  const key = `${kind}:${record.id}`;
  targets.set(key, { key, kind, record, companyId });
}

async function repairScheduleAddressesWithGoogle(
  visits: VisitPayload[],
  fallbackPropertyByCustomerId: Map<string, VisitProperty>
) {
  const apiKey = getGoogleMapsApiKey().trim();
  if (!apiKey) return;

  const targets = new Map<string, AddressRepairTarget>();
  for (const visit of visits) {
    const fallbackProperty = visit.customerId
      ? fallbackPropertyByCustomerId.get(visit.customerId) ?? null
      : null;
    queueAddressRepair(targets, "visit", visit, visit.companyId);
    queueAddressRepair(
      targets,
      "property",
      visit.property ?? fallbackProperty,
      visit.companyId
    );
    queueAddressRepair(targets, "customer", visit.customer, visit.companyId);
  }

  const pending = [...targets.values()].slice(0, 25);
  const geocodeCache = new Map<string, ReturnType<typeof geocodeAddress>>();
  for (let index = 0; index < pending.length; index += 5) {
    await Promise.all(
      pending.slice(index, index + 5).map(async (target) => {
        const query = formatAddressQuery(target.record);
        if (!query) return;
        let lookup = geocodeCache.get(query);
        if (!lookup) {
          lookup = geocodeAddress(query, apiKey).catch(() => null);
          geocodeCache.set(query, lookup);
        }
        const normalized = await lookup;
        if (
          !normalized ||
          normalized.partialMatch ||
          !normalized.address ||
          !normalized.city ||
          !normalized.state ||
          !normalized.zip
        ) {
          return;
        }

        const data = {
          address: normalized.address,
          city: normalized.city,
          state: normalized.state,
          zip: normalized.zip,
        };
        if (target.kind === "visit") {
          await prisma.visit.updateMany({
            where: { id: target.record.id, companyId: target.companyId },
            data,
          });
        } else if (target.kind === "property") {
          await prisma.customerProperty.updateMany({
            where: { id: target.record.id, companyId: target.companyId },
            data: { ...data, latitude: normalized.lat, longitude: normalized.lng },
          });
        } else {
          await prisma.customer.updateMany({
            where: { id: target.record.id, companyId: target.companyId },
            data,
          });
        }
        Object.assign(target.record, data);
      })
    );
  }
}

function serializeVisitWithProperty(
  visit: VisitPayload,
  resolvedProperty: VisitProperty | null
): VisitDTO {
  const subtotal = sumLineItems(visit.lineItems ?? []);
  const discountTotal = sumDiscounts(subtotal, visit.discounts ?? []);
  const assignedUsers = [
    ...(visit.assignedUser ? [visit.assignedUser] : []),
    ...visit.additionalAssignees.map((assignment) => assignment.user),
  ];
  return {
    id: visit.id,
    kind: "VISIT",
    title: visit.title,
    startAt: visit.startAt.toISOString(),
    endAt: visit.endAt.toISOString(),
    division: visit.division,
    status: visit.status,
    tags: visit.tags,
    isCallback: visit.isCallback,
    address: visit.address,
    city: visit.city,
    state: visit.state,
    zip: visit.zip,
    customer: visit.customer,
    property: resolvedProperty,
    serviceArea: visit.serviceArea,
    assignedUser: visit.assignedUser,
    assignedUsers,
    crew: visit.crew,
    notes: visit.notes.map((note) => ({
      id: note.id,
      body: note.body,
      createdAt: note.createdAt.toISOString(),
    })),
    subtotal,
    total: computeTotals(subtotal, discountTotal).total,
    enRouteEtaSeconds: visit.enRouteEtaSeconds,
    enRouteEtaAt: visit.enRouteEtaAt?.toISOString() ?? null,
    enRouteCalculatedAt: visit.enRouteCalculatedAt?.toISOString() ?? null,
  };
}

export function serializeVisit(visit: VisitPayload): VisitDTO {
  return serializeVisitWithProperty(visit, visit.property);
}

/**
 * A migrated visit may only be linked to a customer, while its address lives on
 * that customer's primary property. Visit detail already resolves that fallback;
 * do the same in list/schedule payloads so cards do not incorrectly show “No city”.
 */
export async function serializeVisits(
  visits: VisitPayload[],
  options: { repairAddresses?: boolean } = {}
): Promise<VisitDTO[]> {
  const customerIds = [
    ...new Set(
      visits
        .filter((visit) => !visit.property && visit.customerId)
        .map((visit) => visit.customerId as string)
    ),
  ];

  const fallbackProperties = customerIds.length
    ? await prisma.customerProperty.findMany({
        where: {
          companyId: visits[0].companyId,
          customerId: { in: customerIds },
        },
        orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
        select: { ...visitInclude.property.select, customerId: true },
      })
    : [];
  const propertyByCustomerId = new Map<string, VisitProperty>();
  for (const property of fallbackProperties) {
    const { customerId, ...visitProperty } = property;
    if (!propertyByCustomerId.has(customerId)) {
      propertyByCustomerId.set(customerId, visitProperty);
    }
  }

  if (options.repairAddresses) {
    await repairScheduleAddressesWithGoogle(visits, propertyByCustomerId);
  }

  return visits.map((visit) =>
    serializeVisitWithProperty(
      visit,
      visit.property ??
        (visit.customerId ? propertyByCustomerId.get(visit.customerId) ?? null : null)
    )
  );
}

function buildVisitWhere(
  companyId: string,
  start: Date,
  end: Date,
  filters?: ScheduleFilters
): Prisma.VisitWhereInput {
  const where: Prisma.VisitWhereInput = {
    companyId,
    status: { notIn: [VisitStatus.CANCELLED, VisitStatus.UNSCHEDULED] },
    startAt: { lt: end },
    endAt: { gt: start },
  };

  if (filters?.serviceAreaIds?.length) {
    where.serviceAreaId = { in: filters.serviceAreaIds };
  }
  if (filters?.userIds?.length) {
    where.OR = [
      { assignedUserId: { in: filters.userIds } },
      { additionalAssignees: { some: { userId: { in: filters.userIds } } } },
    ];
  }
  if (filters?.crewIds?.length) {
    where.crewId = { in: filters.crewIds };
  }
  if (filters?.divisions?.length) {
    where.division = { in: filters.divisions as Division[] };
  }

  return where;
}

export type VisitListFilters = {
  search?: string;
  status?: VisitStatus;
  extraWhere?: Prisma.VisitWhereInput;
};

export async function listVisitsForCompany(
  companyId: string,
  filters?: VisitListFilters & { page?: number }
) {
  await expireEnRouteVisits(companyId);
  const where: Prisma.VisitWhereInput = { companyId };

  if (filters?.status) {
    where.status = filters.status;
  } else {
    where.status = { not: VisitStatus.CANCELLED };
  }

  if (filters?.search) {
    const q = filters.search;
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { customer: { name: { contains: q, mode: "insensitive" } } },
    ];
  }

  if (filters?.extraWhere) {
    where.AND = [filters.extraWhere];
  }

  if (filters?.page) {
    const visits = await prisma.visit.findMany({
      where, ...pageWindow(filters.page), orderBy: [{ startAt: "desc" }, { id: "desc" }],
      select: {
        id: true, title: true, startAt: true, status: true,
        customer: { select: { id: true, name: true, doNotService: true } },
        lineItems: { select: { quantity: true, unitPrice: true, total: true } },
        discounts: { select: { type: true, amount: true } },
      },
    });
    return {
      rows: visits.map(({ lineItems, discounts, ...visit }) => {
        const subtotal = sumLineItems(lineItems);
        return { ...visit, total: computeTotals(subtotal, sumDiscounts(subtotal, discounts)).total };
      }),
      total: await prisma.visit.count({ where }),
    };
  }
  const visits = await prisma.visit.findMany({
    where,
    include: visitInclude,
    orderBy: { startAt: "desc" },
    take: 200,
  });
  return { rows: await serializeVisits(visits), total: visits.length };
}

export async function listVisits(
  companyId: string,
  start: Date,
  end: Date,
  filters?: ScheduleFilters
) {
  await expireEnRouteVisits(companyId);
  const visits = await prisma.visit.findMany({
    where: buildVisitWhere(companyId, start, end, filters),
    include: visitInclude,
    orderBy: { startAt: "asc" },
  });
  return serializeVisits(visits, { repairAddresses: true });
}

export async function getScheduleSummary(
  companyId: string,
  start: Date,
  end: Date,
  filters?: ScheduleFilters,
  extraWhere?: Prisma.VisitWhereInput
) {
  const visits = await prisma.visit.findMany({
    where: extraWhere
      ? { AND: [buildVisitWhere(companyId, start, end, filters), extraWhere] }
      : buildVisitWhere(companyId, start, end, filters),
    include: { lineItems: true, discounts: true },
  });

  let revenue = 0;
  let totalMinutes = 0;

  for (const visit of visits) {
    const subtotal = sumLineItems(visit.lineItems);
    const discountTotal = sumDiscounts(subtotal, visit.discounts);
    revenue += computeTotals(subtotal, discountTotal).total;
    totalMinutes += Math.max(0, (visit.endAt.getTime() - visit.startAt.getTime()) / 60000);
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = Math.round(totalMinutes % 60);

  return {
    revenue,
    revenueFormatted: new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(revenue),
    scheduledMinutes: totalMinutes,
    scheduledHoursFormatted: minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`,
  };
}

export async function getScheduleFilters(
  companyId: string,
  viewer?: { id: string; role: string }
) {
  const [serviceAreas, employeesRaw, crewsRaw, company] = await Promise.all([
    prisma.serviceArea.findMany({
      where: { companyId },
      orderBy: { sortOrder: "asc" },
      select: { id: true, name: true, color: true, slug: true },
    }),
    prisma.user.findMany({
      where: { companyId, status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true, color: true, photoUrl: true, division: true, role: true },
    }),
    prisma.crew.findMany({
      where: { companyId },
      orderBy: { name: "asc" },
      include: {
        foreman: { select: { id: true, name: true, color: true, photoUrl: true } },
        members: {
          include: { user: { select: { id: true, name: true, color: true, photoUrl: true } } },
        },
      },
    }),
    prisma.company.findUnique({
      where: { id: companyId },
      select: {
        openTimeSlotsEnabled: true,
        divisionBookingWindows: true,
        arrivalWindowHours: true,
      },
    }),
  ]);

  let employees = employeesRaw;
  let crews = crewsRaw.map((crew) => {
    const avatar =
      crew.foreman ??
      crew.members.find((m) => m.userId === crew.foremanUserId)?.user ??
      crew.members[0]?.user ??
      null;
    return {
      id: crew.id,
      name: crew.name,
      color: crew.color,
      division: crew.division,
      foremanUserId: crew.foremanUserId ?? avatar?.id ?? null,
      photoUrl: avatar?.photoUrl ?? null,
      avatarName: avatar?.name ?? crew.name,
      avatarColor: avatar?.color ?? crew.color,
      members: crew.members,
    };
  });

  if (viewer && isFieldRole(viewer.role)) {
    const crewIds = await getUserCrewIds(companyId, viewer.id);
    employees = employees.filter((employee) => employee.id === viewer.id);
    crews = crews.filter((crew) => crewIds.includes(crew.id));
  }

  const scheduleUserIds = new Set<string>();
  for (const employee of employees) scheduleUserIds.add(employee.id);
  for (const crew of crews) {
    if (crew.foremanUserId) scheduleUserIds.add(crew.foremanUserId);
  }

  const { getEmployeeWorkSchedule } = await import("@/lib/schedule/time-off");
  const { parseDivisionBookingWindows } = await import("@/lib/schedule/open-time-slots");

  const workSchedulesEntries = await Promise.all(
    [...scheduleUserIds].map(async (userId) => {
      const days = await getEmployeeWorkSchedule(companyId, userId);
      return [userId, days] as const;
    })
  );

  return {
    serviceAreas,
    employees,
    crews,
    openTimeSlots: {
      enabled: company?.openTimeSlotsEnabled ?? true,
      windows: parseDivisionBookingWindows(company?.divisionBookingWindows),
      workSchedules: Object.fromEntries(workSchedulesEntries),
    },
    arrivalWindowHours: company?.arrivalWindowHours ?? 3,
  };
}

export async function getVisitForCompany(companyId: string, visitId: string) {
  await expireEnRouteVisits(companyId, visitId);
  await attachEstimateInvoicesForVisit({ companyId, visitId });
  return prisma.visit.findFirst({
    where: { id: visitId, companyId },
    include: visitDetailInclude,
  });
}

export type VisitDetailRecord = NonNullable<Awaited<ReturnType<typeof getVisitForCompany>>>;

export async function resolveVisitProperty(visit: VisitDetailRecord) {
  if (visit.property) return visit.property;
  if (!visit.customerId) return null;

  return prisma.customerProperty.findFirst({
    where: { companyId: visit.companyId, customerId: visit.customerId },
    orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
    select: visitInclude.property.select,
  });
}

function serializeVisitEstimateSummary(
  estimate: VisitDetailRecord["estimates"][number]
) {
  const optionTotals = estimate.options.map((option) => toNumber(option.total));
  const optionCount = estimate.options.length;
  const fallbackTotal = toNumber(estimate.total);
  const hasOptionPrices = optionTotals.some((value) => value > 0);
  const optionMinTotal = hasOptionPrices ? Math.min(...optionTotals) : fallbackTotal;
  const optionMaxTotal = hasOptionPrices ? Math.max(...optionTotals) : fallbackTotal;

  return {
    id: estimate.id,
    estimateNumber: estimate.estimateNumber,
    displayNumber: estimate.estimateNumber,
    status: estimate.status,
    total: fallbackTotal,
    createdAt: estimate.createdAt.toISOString(),
    optionCount,
    optionMinTotal,
    optionMaxTotal,
  };
}

export async function serializeVisitDetail(
  visit: VisitDetailRecord,
  extras?: { etaWarning?: string }
) {
  const property = await resolveVisitProperty(visit);
  const assignedUsers = [
    ...(visit.assignedUser ? [visit.assignedUser] : []),
    ...visit.additionalAssignees.map((assignment) => assignment.user),
  ];

  return {
    ...visit,
    designExportMetadata: holidayVisitPlan(visit.designExportMetadata, (visit.designExportMetadata as {approvedOptionLetter?: string} | null)?.approvedOptionLetter) ?? visit.designExportMetadata,
    property,
    assignedUsers,
    estimates: visit.estimates.map(serializeVisitEstimateSummary),
    invoices: visit.invoices.map((invoice) => ({
      ...invoice,
      total: toNumber(invoice.total),
      createdAt: invoice.createdAt.toISOString(),
      paidAt: invoice.paidAt?.toISOString() ?? null,
      payments: invoice.payments.map((payment) => ({
        ...payment,
        amount: toNumber(payment.amount),
        paidAt: payment.paidAt.toISOString(),
        refundedAt: payment.refundedAt?.toISOString() ?? null,
      })),
    })),
    startAt: visit.startAt.toISOString(),
    endAt: visit.endAt.toISOString(),
    enRouteEtaAt: visit.enRouteEtaAt?.toISOString() ?? null,
    enRouteCalculatedAt: visit.enRouteCalculatedAt?.toISOString() ?? null,
    enRouteOriginLat: visit.enRouteOriginLat ? Number(visit.enRouteOriginLat) : null,
    enRouteOriginLng: visit.enRouteOriginLng ? Number(visit.enRouteOriginLng) : null,
    eta: formatVisitEtaPayload(visit),
    ...(extras?.etaWarning ? { etaWarning: extras.etaWarning } : {}),
  };
}

export async function nextInvoiceNumber(companyId: string, db: Pick<Prisma.TransactionClient, "$queryRaw"> = prisma) {
  const [row] = await db.$queryRaw<{ lastNumber: bigint }[]>`
    INSERT INTO "InvoiceCounter" ("companyId", "lastNumber")
    SELECT input.id, COALESCE(max(substring(i."invoiceNumber" from '^INV-([0-9]{1,18})$')::bigint), 0) + 1
      FROM (VALUES (${companyId}::text)) AS input(id)
      LEFT JOIN "Invoice" i ON i."companyId" = input.id
      GROUP BY input.id
    ON CONFLICT ("companyId") DO UPDATE
      SET "lastNumber" = GREATEST("InvoiceCounter"."lastNumber" + 1, EXCLUDED."lastNumber")
    RETURNING "lastNumber"
  `;
  return "INV-" + String(row.lastNumber).padStart(5, "0");
}

export { serializeVisit as serializeJob, listVisits as listScheduleJobs, visitInclude as jobInclude };
