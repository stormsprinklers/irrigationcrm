import { EstimateStatus, Prisma } from "@prisma/client";
import { pageWindow } from "@/lib/list-page";
import { expireSentEstimate } from "./expiry";
import { ensureEstimateOptions, serializeOption } from "@/lib/estimates/options";
import { estimateOptionPhotoUrl } from "@/lib/blob/urls";
import { customerEstimateUrl } from "@/lib/company/customer-url";
import { createEstimatePreviewToken } from "@/lib/portal/estimate-preview";
import { prisma } from "@/lib/prisma";
import { computeTotals, sumDiscounts, sumLineItems, toNumber } from "@/lib/visits/totals";
import type { EstimateDTO, EstimateListItem } from "./types";

export const estimateInclude = {
  customer: { select: { id: true, name: true, phone: true, email: true, doNotService: true } },
  property: { select: { id: true, name: true, address: true, city: true, state: true, zip: true } },
  visit: { select: { id: true, title: true, startAt: true } },
  sentBy: { select: { id: true, name: true, firstName: true, lastName: true } },
  options: { orderBy: { sortOrder: "asc" as const } },
  lineItems: {
    orderBy: { sortOrder: "asc" as const },
    include: { priceBookItem: { select: { type: true, unit: true, sku:true, imageUrl:true } } },
  },
  discounts: true,
  notes: { orderBy: { createdAt: "desc" as const } },
  attachments: { orderBy: { createdAt: "desc" as const } },
} satisfies Prisma.EstimateInclude;

type EstimatePayload = Prisma.EstimateGetPayload<{ include: typeof estimateInclude }>;

async function attachNoteAuthors(
  notes: EstimatePayload["notes"]
): Promise<EstimateDTO["notes"]> {
  if (!notes.length) return [];
  const authorIds = [...new Set(notes.map((n) => n.authorId))];
  const authors = await prisma.user.findMany({
    where: { id: { in: authorIds } },
    select: { id: true, name: true },
  });
  const authorMap = new Map(authors.map((a) => [a.id, a]));
  return notes.map((note) => ({
    id: note.id,
    body: note.body,
    createdAt: note.createdAt.toISOString(),
    author: authorMap.get(note.authorId) ?? null,
  }));
}

export function serializeEstimate(
  estimate: EstimatePayload,
  notes?: EstimateDTO["notes"],
  portalPath: string | null = null,
  staffPreviewPath: string | null = null,
  financingUrl: string | null = null
): EstimateDTO {
  const optionCount = estimate.options?.length ?? 0;
  const options = (estimate.options ?? []).map((option) =>
    serializeOption(
      option,
      estimate.estimateNumber,
      optionCount,
      option.photoUrl ? estimateOptionPhotoUrl(option.photoUrl) : null
    )
  );

  return {
    id: estimate.id,
    estimateNumber: estimate.estimateNumber ?? null,
    publicToken: estimate.publicToken,
    portalPath,
    staffPreviewPath,
    status: estimate.status,
    expiresAt: estimate.expiresAt?.toISOString() ?? null,
    depositRequired: estimate.depositRequired,
    depositType: estimate.depositType,
    depositAmount: estimate.depositAmount != null ? toNumber(estimate.depositAmount) : null,
    depositThreshold: toNumber(estimate.depositThreshold),
    signatureBlobUrl: estimate.signatureBlobUrl,
    signedAt: estimate.signedAt?.toISOString() ?? null,
    approvedAt: estimate.approvedAt?.toISOString() ?? null,
    employeeApproval: estimate.signedAt ? null : ((estimate.designExportMetadata as { employeeApproval?: EstimateDTO["employeeApproval"] } | null)?.employeeApproval ?? null),
    sentAt:
      estimate.sentAt?.toISOString() ??
      (estimate.status === EstimateStatus.SENT ? estimate.updatedAt.toISOString() : null),
    sentBy: estimate.sentBy,
    selectedOptionId: estimate.selectedOptionId ?? null,
    subtotal: toNumber(estimate.subtotal),
    discountTotal: toNumber(estimate.discountTotal),
    total: toNumber(estimate.total),
    createdAt: estimate.createdAt.toISOString(),
    updatedAt: estimate.updatedAt.toISOString(),
    customer: estimate.customer,
    property: estimate.property,
    visit: estimate.visit
      ? {
          id: estimate.visit.id,
          title: estimate.visit.title,
          startAt: estimate.visit.startAt.toISOString(),
        }
      : null,
    options,
    lineItems: estimate.lineItems.map((item) => ({
      id: item.id,
      optionId: item.optionId ?? null,
      name: item.name,
      description: item.description,
      quantity: toNumber(item.quantity),
      unitPrice: toNumber(item.unitPrice),
      unit: item.unit?.trim() || item.priceBookItem?.unit?.trim() || "each",
      ...(item.priceBookItem?.sku?.startsWith("INST-") && item.priceBookItem.imageUrl?.startsWith("/installation/") ? {sku:item.priceBookItem.sku,imageUrl:item.priceBookItem.imageUrl} : {}),
      itemType: item.priceBookItem?.type ?? null,
      total: toNumber(item.total),
      sortOrder: item.sortOrder,
      priceBookItemId: item.priceBookItemId,
    })),
    discounts: estimate.discounts.map((d) => ({
      id: d.id,
      optionId: d.optionId ?? null,
      label: d.label,
      type: d.type,
      amount: toNumber(d.amount),
    })),
    notes: notes ?? [],
    attachments: estimate.attachments.map((a) => ({
      id: a.id,
      blobUrl: a.blobUrl,
      fileName: a.fileName,
      mimeType: a.mimeType,
      createdAt: a.createdAt.toISOString(),
    })),
    designProjectId: estimate.designProjectId ?? null,
    designVersionId: estimate.designVersionId ?? null,
    designExportMetadata: (estimate.designExportMetadata as Record<string, unknown> | null) ?? null,
    estimatedManHours: estimate.estimatedManHours ?? null,
    installDurationDays: estimate.installDurationDays ?? null,
    needsScheduling: estimate.needsScheduling ?? false,
    designInternalBom: estimate.designInternalBom ?? null,
    premiumOptionTotal:
      estimate.premiumOptionTotal != null ? toNumber(estimate.premiumOptionTotal) : null,
    selectedQuoteTier: estimate.selectedQuoteTier ?? null,
    financingUrl,
  };
}

export function serializeEstimateListItem(estimate: Pick<EstimatePayload, "id" | "estimateNumber" | "status" | "total" | "createdAt" | "expiresAt" | "customer" | "visit"> & { options: { id: string }[] }): EstimateListItem {
  const optionCount = estimate.options?.length ?? 0;
  return {
    id: estimate.id,
    estimateNumber: estimate.estimateNumber ?? null,
    status: estimate.status,
    total: toNumber(estimate.total),
    createdAt: estimate.createdAt.toISOString(),
    expiresAt: estimate.expiresAt?.toISOString() ?? null,
    customer: estimate.customer,
    visit: estimate.visit
      ? {
          id: estimate.visit.id,
          title: estimate.visit.title,
          startAt: estimate.visit.startAt.toISOString(),
        }
      : null,
    optionCount,
    displayNumber:
      optionCount > 1
        ? `${estimate.estimateNumber ?? "EST"} (${optionCount} options)`
        : estimate.estimateNumber ?? null,
  };
}

export function computeEstimateExpiry(expiryDays: number) {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + expiryDays);
  return expiresAt;
}

export async function applyEstimateExpiry(estimateId: string, status: EstimateStatus, expiresAt: Date | null) {
  if (status !== EstimateStatus.SENT || !expiresAt || expiresAt >= new Date()) return status;
  if (await expireSentEstimate(estimateId, expiresAt)) return EstimateStatus.EXPIRED;
  const current = await prisma.estimate.findUnique({ where: { id: estimateId }, select: { status: true } });
  return current?.status ?? status;
}

export async function recalculateEstimateTotals(estimateId: string) {
  await ensureEstimateOptions(estimateId);

  const estimate = await prisma.estimate.findUnique({
    where: { id: estimateId },
    include: {
      options: { orderBy: { sortOrder: "asc" } },
      lineItems: true,
      discounts: true,
    },
  });
  if (!estimate) return null;

  for (const option of estimate.options) {
    const lineItems = estimate.lineItems.filter((item) => item.optionId === option.id);
    const discounts = estimate.discounts.filter((d) => d.optionId === option.id);
    const subtotal = sumLineItems(lineItems);
    const discountTotal = sumDiscounts(subtotal, discounts);
    const totals = computeTotals(subtotal, discountTotal);
    await prisma.estimateOption.update({
      where: { id: option.id },
      data: {
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        total: totals.total,
      },
    });
  }

  const refreshed = await prisma.estimate.findUnique({
    where: { id: estimateId },
    include: { options: { orderBy: { sortOrder: "asc" } } },
  });
  if (!refreshed) return null;

  const selected =
    refreshed.options.find((o) => o.id === refreshed.selectedOptionId) ?? refreshed.options[0];

  if (!selected) {
    return prisma.estimate.update({
      where: { id: estimateId },
      data: { subtotal: 0, discountTotal: 0, total: 0 },
    });
  }

  return prisma.estimate.update({
    where: { id: estimateId },
    data: {
      selectedOptionId: refreshed.selectedOptionId ?? selected.id,
      subtotal: selected.subtotal,
      discountTotal: selected.discountTotal,
      total: selected.total,
    },
  });
}

export async function getEstimateForCompany(companyId: string, estimateId: string) {
  const estimate = await prisma.estimate.findFirst({
    where: { id: estimateId, companyId },
    include: estimateInclude,
  });
  if (!estimate) return null;

  await ensureEstimateOptions(estimateId);
  await applyEstimateExpiry(estimate.id, estimate.status, estimate.expiresAt);
  const refreshed = await prisma.estimate.findFirst({
    where: { id: estimateId, companyId },
    include: estimateInclude,
  });
  if (!refreshed) return null;

  const notes = await attachNoteAuthors(refreshed.notes);
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { portalSlug: true, bookingSlug: true, customerBaseUrl: true, estimateFinancingUrl: true },
  });
  const slug = company?.portalSlug ?? company?.bookingSlug ?? null;
  const portalPath = slug
    ? customerEstimateUrl(company, refreshed.publicToken, refreshed.id)
    : null;
  let staffPreviewPath: string | null = null;
  if (portalPath) {
    const previewUrl = new URL(portalPath);
    previewUrl.searchParams.set("preview", "1");
    previewUrl.searchParams.set(
      "previewToken",
      createEstimatePreviewToken({ companyId, estimateId: refreshed.id })
    );
    staffPreviewPath = previewUrl.toString();
  }
  return serializeEstimate(
    refreshed,
    notes,
    portalPath,
    staffPreviewPath,
    company?.estimateFinancingUrl ?? null
  );
}

export async function listEstimates(
  companyId: string,
  filters?: { page?: number; customerId?: string; visitId?: string; status?: EstimateStatus; search?: string }
) {
  const where: Prisma.EstimateWhereInput = { companyId };

  if (filters?.customerId) where.customerId = filters.customerId;
  if (filters?.visitId) where.visitId = filters.visitId;
  if (filters?.status) where.status = filters.status;

  if (filters?.search?.trim()) {
    const q = filters.search.trim();
    where.OR = [
      { customer: { name: { contains: q, mode: "insensitive" } } },
      { customer: { email: { contains: q, mode: "insensitive" } } },
      { estimateNumber: { contains: q, mode: "insensitive" } },
    ];
  }

  const now = new Date();
  const pastDue = { status: EstimateStatus.SENT, expiresAt: { lt: now } };
  if (filters?.status === EstimateStatus.EXPIRED) {
    delete where.status;
    where.AND = [{ OR: [{ status: EstimateStatus.EXPIRED }, pastDue] }];
  } else if (filters?.status === EstimateStatus.SENT) {
    where.AND = [{ OR: [{ expiresAt: null }, { expiresAt: { gte: now } }] }];
  }
  const estimates = await prisma.estimate.findMany({
    where,
    select: {
      id: true, estimateNumber: true, status: true, total: true, createdAt: true, expiresAt: true,
      customer: estimateInclude.customer, visit: estimateInclude.visit,
      options: { select: { id: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...pageWindow(filters?.page, 500),
  });
  const rows = estimates.map(row => serializeEstimateListItem(
    row.status === EstimateStatus.SENT && row.expiresAt && row.expiresAt < now
      ? { ...row, status: EstimateStatus.EXPIRED } : row
  ));
  return { rows, total: filters?.page ? await prisma.estimate.count({ where }) : rows.length };
}
