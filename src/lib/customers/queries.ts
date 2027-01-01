import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { customerSegmentWhere } from "@/lib/customers/lifetime-value";
import { phoneDigitsKey } from "@/lib/inbox/phone";
import type { CustomerDTO, CustomerListFilters, CustomerPropertyDTO } from "./types";

export const customerInclude = {
  _count: { select: { properties: true, visits: true, estimates: true, invoices: true } },
} satisfies Prisma.CustomerInclude;

type CustomerPayload = Prisma.CustomerGetPayload<{ include: typeof customerInclude }>;

export function serializeCustomer(customer: CustomerPayload): CustomerDTO {
  return {
    id: customer.id,
    name: customer.name,
    companyName: customer.companyName,
    address: customer.address,
    city: customer.city,
    state: customer.state,
    zip: customer.zip,
    phone: customer.phone,
    email: customer.email,
    leadSource: customer.leadSource,
    attributionChannel: customer.attributionChannel,
    attributionCampaign: customer.attributionCampaign,
    attributionSource: customer.attributionSource,
    attributionMedium: customer.attributionMedium,
    attributionContent: customer.attributionContent,
    attributionTerm: customer.attributionTerm,
    gclid: customer.gclid,
    gbraid: customer.gbraid,
    wbraid: customer.wbraid,
    fbc: customer.fbc,
    fbp: customer.fbp,
    metaLeadId: customer.metaLeadId,
    userAgent: customer.userAgent,
    firstTouchAt: customer.firstTouchAt?.toISOString() ?? null,
    firstTouchMethod: customer.firstTouchMethod ?? null,
    status: customer.status,
    doNotService: customer.doNotService,
    marketingEmailOptOut: customer.marketingEmailOptOut,
    marketingSmsOptOut: customer.marketingSmsOptOut,
    appointmentReminderEmailOptOut: customer.appointmentReminderEmailOptOut,
    appointmentReminderSmsOptOut: customer.appointmentReminderSmsOptOut,
    tags: customer.tags ?? [],
    pipelineStage: customer.pipelineStage,
    pipelineLeadAt: customer.pipelineLeadAt?.toISOString() ?? null,
    pipelineQualifiedAt: customer.pipelineQualifiedAt?.toISOString() ?? null,
    pipelineConvertedAt: customer.pipelineConvertedAt?.toISOString() ?? null,
    pipelineSoldAt: customer.pipelineSoldAt?.toISOString() ?? null,
    pipelineDisqualifiedAt: customer.pipelineDisqualifiedAt?.toISOString() ?? null,
    createdAt: customer.createdAt.toISOString(),
    updatedAt: customer.updatedAt.toISOString(),
    propertyCount: customer._count.properties,
    visitCount: customer._count.visits,
    estimateCount: customer._count.estimates,
    invoiceCount: customer._count.invoices,
  };
}

export function serializeProperty(property: {
  id: string;
  customerId: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  isPrimary: boolean;
  designProjectId?: string | null;
  irrigationZoneCount?: number | null;
  shutoffValveLocation?: string | null;
  controllerLocation?: string | null;
  irrigationMapStatus?: string | null;
  createdAt: Date;
}): CustomerPropertyDTO {
  return {
    id: property.id,
    customerId: property.customerId,
    name: property.name,
    address: property.address,
    city: property.city,
    state: property.state,
    zip: property.zip,
    isPrimary: property.isPrimary,
    designProjectId: property.designProjectId ?? null,
    irrigationZoneCount: property.irrigationZoneCount ?? null,
    shutoffValveLocation: property.shutoffValveLocation ?? null,
    controllerLocation: property.controllerLocation ?? null,
    irrigationMapStatus: property.irrigationMapStatus ?? null,
    createdAt: property.createdAt.toISOString(),
  };
}

export function customerListWhere(companyId: string, filters: CustomerListFilters = {}) {
  const where: Prisma.CustomerWhereInput = { companyId };
  if (filters.eligibleIds) where.id = { in: filters.eligibleIds };
  // Scheduling and customer pickers use typed searches. Keep Giving submissions
  // out of ordinary lists without changing their marketing or pipeline eligibility.
  if (!filters.search?.trim()) where.givingProgramOnly = false;
  const and: Prisma.CustomerWhereInput[] = [];

  if (filters.search?.trim()) {
    const q = filters.search.trim();
    const digits = /^[+()\d.\s-]+$/.test(q) ? phoneDigitsKey(q) : null;
    const phoneTerms = digits && digits.length >= 3 && digits !== q ? [q, digits] : [q];
    and.push({
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
        { companyName: { contains: q, mode: "insensitive" } },
        { address: { contains: q, mode: "insensitive" } },
        { city: { contains: q, mode: "insensitive" } },
        ...phoneTerms.flatMap((contains) => [
          { phone: { contains } },
          { phones: { some: { phone: { contains } } } },
        ]),
      ],
    });
  }

  if (filters.city?.trim()) {
    const q = filters.city.trim();
    and.push({
      OR: [
        { city: { contains: q, mode: "insensitive" } },
        { properties: { some: { city: { contains: q, mode: "insensitive" } } } },
      ],
    });
  }

  if (filters.zip?.trim()) {
    const q = filters.zip.trim();
    and.push({
      OR: [
        { zip: { contains: q, mode: "insensitive" } },
        { properties: { some: { zip: { contains: q, mode: "insensitive" } } } },
      ],
    });
  }

  if (filters.leadSource?.trim()) {
    and.push({
      leadSource: { contains: filters.leadSource.trim(), mode: "insensitive" },
    });
  }

  if (filters.company?.trim()) {
    and.push({
      companyName: { contains: filters.company.trim(), mode: "insensitive" },
    });
  }

  if (filters.doNotService === "true") and.push({ doNotService: true });
  if (filters.doNotService === "false") and.push({ doNotService: false });

  if (filters.status === "ARCHIVED") {
    and.push({ status: "ARCHIVED" });
  } else if (filters.status !== "ALL") {
    and.push({ status: "ACTIVE" });
  }

  const segmentWhere = customerSegmentWhere(filters.segment);
  if (segmentWhere) and.push(segmentWhere);

  if (and.length > 0) {
    where.AND = and;
  }

  return where;
}

export async function countCustomers(companyId: string, filters: CustomerListFilters = {}) {
  return prisma.customer.count({ where: customerListWhere(companyId, filters) });
}

export async function listCustomers(
  companyId: string,
  filters: CustomerListFilters = {},
  options: { skip?: number; take?: number; sortBy?: "name" | "phone" | "email"; sortDesc?: boolean } = {}
) {
  const customers = await prisma.customer.findMany({
    where: customerListWhere(companyId, filters),
    include: customerInclude,
    orderBy: [{ [options.sortBy ?? "name"]: options.sortDesc ? "desc" : "asc" }, { id: "asc" }],
    skip: options.skip ?? 0,
    take: options.take ?? 25,
  });

  let paidCustomerIds: Set<string> | null = null;
  if (!filters.segment && customers.length > 0) {
    const paid = await prisma.invoice.findMany({
      where: {
        companyId,
        customerId: { in: customers.map((customer) => customer.id) },
        status: { not: "VOID" },
        payments: { some: { refundedAt: null } },
      },
      distinct: ["customerId"],
      select: { customerId: true },
    });
    paidCustomerIds = new Set(paid.map((invoice) => invoice.customerId));
  }

  return customers.map((customer) => ({
    ...serializeCustomer(customer),
    isContact:
      filters.segment === "CONTACTS"
        ? true
        : filters.segment === "CUSTOMERS"
          ? false
          : !paidCustomerIds?.has(customer.id),
  }));
}

export async function getCustomerForCompany(companyId: string, customerId: string) {
  return prisma.customer.findFirst({
    where: { id: customerId, companyId },
    include: customerInclude,
  });
}

export async function listCustomerProperties(companyId: string, customerId: string) {
  return prisma.customerProperty.findMany({
    where: { customerId, companyId },
    orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
  });
}
