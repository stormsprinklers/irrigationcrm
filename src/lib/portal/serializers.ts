import { customerEstimateDescription } from "./estimate-copy";
import type { VisitStatus } from "@prisma/client";
import {
  HOLIDAY_PERMANENT_DETAIL,
  holidayBuyBreakdownLines,
} from "@/lib/holiday-lighting/pricing";
import {
  customerHolidayPlan,
  holidayStrandMapFromMetadata,
  parseHolidayStrandMap,
} from "@/lib/holiday-lighting/strand-map";
import { HOLIDAY_PREVIEW_DISCLAIMER } from "@/lib/holiday-lighting/types";
import { parseHolidayLeaseCommitmentYears } from "@/lib/holiday-lighting/lease-commitment";
import { toNumber } from "@/lib/visits/totals";
import {
  customerFacingHolidayCategoryDescription,
  customerFacingHolidayDescription as hideHolidayFootage,
  customerFacingHolidayPlacementName,
  isRedundantHolidayInstallationLine,
} from "@/lib/estimates/customer-facing-lines";
import { absolutePublicBlobUrl, estimateOptionPhotoUrl } from "@/lib/blob/urls";
import { getPortalInvoiceDisplay } from "./invoice-display";
import {
  buildHolidaySubscriptionAgreement,
  isSeasonalHolidaySubscriptionOption,
  type HolidaySubscriptionAgreementData,
} from "@/lib/holiday-lighting/subscription-agreement";

function customerFacingHolidayDescription(description: string | null) {
  return hideHolidayFootage(
    description
      ?.replace(/unmarked-up material cost/gi, "material cost")
      .replace(/yearly recurring service(?! commitment)/gi, "Yearly recurring service commitment") ??
      description
  );
}

function permanentLightingDescription(description: string | null) {
  if (!description) return description;
  const paragraphs = description
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .filter(
      (paragraph) =>
        !/yearly recurring service/i.test(paragraph) &&
        !/cancel by paying the (?:unmarked-up )?material cost/i.test(paragraph)
    );
  const normalized = paragraphs
    .join("\n\n")
    .replace(
      /A complete permanent holiday lighting service with company-provided materials, professional installation, maintenance, and a lifetime warranty\./gi,
      HOLIDAY_PERMANENT_DETAIL
    )
    .replace(/Permanent Holiday Lighting Service/gi, "Permanent Holiday Lighting Installation");
  return normalized || HOLIDAY_PERMANENT_DETAIL;
}

/** Portal visit detail — only customer-safe fields (no internal notes). */
export function serializePortalVisit(visit: {
  id: string;
  title: string;
  status: VisitStatus;
  startAt: Date | null;
  endAt: Date | null;
  workSummary?: string | null;
  customerWorkSummary?: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  assignedUser?: { name: string; photoUrl: string | null; title: string | null } | null;
  property?: {
    id: string;
    name: string;
    address: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
  } | null;
  lineItems?: Array<{
    id: string;
    name: string;
    description: string | null;
    quantity: { toNumber?: () => number } | number;
    unitPrice: { toNumber?: () => number } | number;
    total: { toNumber?: () => number } | number;
  }>;
  attachments?: Array<{
    id: string;
    fileName: string;
    mimeType: string;
    createdAt: Date;
  }>;
}) {
  return {
    id: visit.id,
    title: visit.title,
    status: visit.status,
    startAt: visit.startAt?.toISOString() ?? null,
    endAt: visit.endAt?.toISOString() ?? null,
    workSummary: visit.customerWorkSummary?.trim() ||
      (visit.id.startsWith("hcp_") ? null : visit.workSummary?.trim()) || null,
    technician: visit.assignedUser
      ? {
          name: visit.assignedUser.name,
          photoUrl: visit.assignedUser.photoUrl,
          title: visit.assignedUser.title,
        }
      : null,
    lineItems: (visit.lineItems ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      quantity: typeof item.quantity === "number" ? item.quantity : toNumber(item.quantity as never),
      unitPrice: typeof item.unitPrice === "number" ? item.unitPrice : toNumber(item.unitPrice as never),
      total: typeof item.total === "number" ? item.total : toNumber(item.total as never),
    })),
    attachments: (visit.attachments ?? []).filter(a => !a.id.startsWith("hcp_private_")).map((a) => ({
      id: a.id,
      fileName: a.fileName,
      mimeType: a.mimeType,
      createdAt: a.createdAt.toISOString(),
      url: `/api/portal/blob?visitAttachmentId=${encodeURIComponent(a.id)}`,
      isImage: a.mimeType.startsWith("image/"),
      isVideo: a.mimeType.startsWith("video/"),
    })),
  };
}

export function serializePortalInvoice(invoice: {
  id: string;
  invoiceNumber: string;
  status: string;
  total: { toNumber?: () => number } | number;
  publicToken: string;
  createdAt: Date;
  paidAt: Date | null;
  payments: Array<{ amount: { toNumber?: () => number } | number; refundedAt: Date | null }>;
  maintenanceBillingPeriods?: Array<{ id: string }>;
}) {
  const total = typeof invoice.total === "number" ? invoice.total : toNumber(invoice.total as never);
  const amountPaid = invoice.payments.reduce((sum, p) => {
    if (p.refundedAt) return sum;
    const amt = typeof p.amount === "number" ? p.amount : toNumber(p.amount as never);
    return sum + amt;
  }, 0);

  const balanceDue = Math.max(0, total - amountPaid);
  const display = getPortalInvoiceDisplay({ status: invoice.status, balanceDue });
  const isMaintenancePlan = (invoice.maintenanceBillingPeriods?.length ?? 0) > 0;

  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    status: invoice.status,
    total,
    amountPaid,
    balanceDue: display.balanceDue,
    isPayable: display.isPayable,
    isMaintenancePlan,
    statusLabel: display.statusLabel,
    publicToken: invoice.publicToken,
    createdAt: invoice.createdAt.toISOString(),
    paidAt: invoice.paidAt?.toISOString() ?? null,
  };
}

export function serializePortalEstimate(estimate: {
  planOffer?:unknown;
  id: string;
  publicToken: string;
  status: string;
  estimateNumber?: string | null;
  selectedOptionId?: string | null;
  total: { toNumber?: () => number } | number;
  subtotal: { toNumber?: () => number } | number;
  discountTotal: { toNumber?: () => number } | number;
  expiresAt: Date | null;
  signedAt: Date | null;
  signatureBlobUrl: string | null;
  createdAt: Date;
  depositRequired?: boolean;
  depositType?: string | null;
  depositAmount?: { toNumber?: () => number } | number | null;
  depositThreshold?: { toNumber?: () => number } | number | null;
  depositPaidAt?: Date | null;
  needsScheduling?: boolean;
  designProjectId?: string | null;
  designExportMetadata?: unknown;
  premiumOptionTotal?: { toNumber?: () => number } | number | null;
  selectedQuoteTier?: string | null;
  options?: Array<{
    id: string;
    letter: string | null;
    label: string;
    description?: string | null;
    internalNotes?: string | null;
    photoUrl?: string | null;
    photoAssetId?: string | null;
    declinedAt?: Date | null;
    sortOrder: number;
    subtotal: { toNumber?: () => number } | number;
    discountTotal: { toNumber?: () => number } | number;
    total: { toNumber?: () => number } | number;
  }>;
  lineItems: Array<{
    optionId?: string | null;
    name: string;
    description: string | null;
    quantity: { toNumber?: () => number } | number;
    unitPrice: { toNumber?: () => number } | number;
    unit?: string | null;
    total: { toNumber?: () => number } | number;
    sortOrder: number;
    priceBookItem?: { type: string; sku?:string|null;imageUrl?:string|null } | null;
  }>;
  discounts?: Array<{
    optionId?: string | null;
    label: string | null;
    type: string;
    amount: { toNumber?: () => number } | number;
  }>;
  visit?: {
    id: string;
    title: string;
    startAt: Date | null;
    endAt: Date | null;
    assignedUser?: { name: string; photoUrl: string | null; title: string | null } | null;
  } | null;
  customer?: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    city?: string | null;
    state?: string | null;
    zip?: string | null;
  } | null;
  property?: {
    address?: string | null;
    city?: string | null;
    state?: string | null;
    zip?: string | null;
  } | null;
  company?: {
    estimateWarrantyText?: string | null;
    deferredVisitDepositThreshold?: { toNumber?: () => number } | number | null;
  } | null;
}, publicBaseUrl?: string | null) {
  const hasDesign = Boolean(estimate.designProjectId);
  const meta =
    estimate.designExportMetadata && typeof estimate.designExportMetadata === "object"
      ? (estimate.designExportMetadata as Record<string, unknown>)
      : null;
  const internalNotes: unknown[] = [meta?.notes, ...(estimate.options ?? []).map(option => option.internalNotes)];
  if (Array.isArray(meta?.options)) {
    for (const option of meta.options) {
      if (option && typeof option === "object") internalNotes.push((option as Record<string, unknown>).notes);
    }
  }
  const holidayStrandMap = holidayStrandMapFromMetadata(meta);
  const holidayPreviewImageUrl =
    typeof meta?.previewImageUrl === "string"
      ? estimateOptionPhotoUrl(meta.previewImageUrl, publicBaseUrl)
      : null;
  const holidayPreviewDisclaimer =
    typeof meta?.previewDisclaimer === "string"
      ? meta.previewDisclaimer
      : holidayPreviewImageUrl
        ? HOLIDAY_PREVIEW_DISCLAIMER
        : null;
  const isHolidayLightingQuote = meta?.source === "holiday-lighting-quote";
  const holidayRecurringService = meta?.recurringYearlyService === true;
  const hasHolidayLighting = Boolean(
    isHolidayLightingQuote || holidayStrandMap || holidayPreviewImageUrl
  );
  const optionCount = estimate.options?.length ?? 0;
  const holidayMetadataOptions = Array.isArray(meta?.options)
    ? meta.options.filter(
        (option): option is Record<string, unknown> =>
          Boolean(option) && typeof option === "object" && !Array.isArray(option)
      )
    : [];
  const holidayMetadataByOptionId = new Map(
    (estimate.options ?? []).map((option, index) => [
      option.id,
      holidayMetadataOptions.find((item) => item.letter === option.letter) ??
        holidayMetadataOptions[index],
    ])
  );
  const options = (estimate.options ?? []).map((option, index) => {
    const letter = option.letter;
    const base = estimate.estimateNumber?.trim() || "EST";
    const displayNumber = optionCount <= 1 ? base : `${base}${letter || "A"}`;
    const holidayOption = isHolidayLightingQuote
      ? holidayMetadataOptions.find((item) => item.letter === letter) ??
        holidayMetadataOptions[index]
      : undefined;
    const pricingMode =
      typeof holidayOption?.pricingMode === "string" ? holidayOption.pricingMode : null;
    const rawCancellationFee = Number(holidayOption?.cancellationFee ?? 0);
    const description = customerEstimateDescription(option.description, internalNotes);
    const recurringYearlyService = pricingMode === "permanent"
      ? false
      : typeof holidayOption?.recurringYearlyService === "boolean"
        ? holidayOption.recurringYearlyService
        : holidayRecurringService;
    const optionStrandMap = parseHolidayStrandMap(holidayOption?.strandMap) ?? holidayStrandMap;
    return {
      id: option.id,
      letter: option.letter,
      label:
        pricingMode === "permanent"
          ? option.label.replace(
              /Permanent Holiday Lighting Service/gi,
              "Permanent Holiday Lighting Installation"
            )
          : option.label,
      description:
        pricingMode === "permanent"
          ? permanentLightingDescription(description)
          : customerFacingHolidayDescription(description),
      photoUrl: estimateOptionPhotoUrl(option.photoUrl, publicBaseUrl),
      declinedAt: option.declinedAt?.toISOString() ?? null,
      sortOrder: option.sortOrder,
      popular: hasHolidayLighting && (option.letter === "B" || option.label === "Lease Lights"),
      subtotal: toNumber(option.subtotal as never),
      discountTotal: toNumber(option.discountTotal as never),
      total: toNumber(option.total as never),
      displayNumber,
      pricingMode,
      recurringYearlyService,
      holidayPlan: customerHolidayPlan(optionStrandMap, holidayOption?.billedLengthFt),
      cancellationFee:
        pricingMode !== "permanent" && Number.isFinite(rawCancellationFee) && rawCancellationFee >= 0
          ? Math.round(rawCancellationFee * 100) / 100
          : 0,
      leaseContractYears:
        pricingMode === "lease"
          ? parseHolidayLeaseCommitmentYears(holidayOption?.leaseContractYears)
          : null,
    };
  });

  let lineItems = estimate.lineItems.map((item) => ({
    optionId: item.optionId ?? null,
    name: hasHolidayLighting
      ? customerFacingHolidayPlacementName(item.name)
      : item.name,
    description: hasHolidayLighting
      ? customerFacingHolidayCategoryDescription({
          name: item.name,
          description: customerFacingHolidayDescription(item.description),
          colorPattern:
            item.optionId &&
            typeof holidayMetadataByOptionId.get(item.optionId)?.colorPattern === "string"
              ? (holidayMetadataByOptionId.get(item.optionId)?.colorPattern as string)
              : null,
        })
      : item.description,
    quantity: toNumber(item.quantity as never),
    unitPrice: toNumber(item.unitPrice as never),
    unit: item.unit?.trim() || "each",
    total: toNumber(item.total as never),
    sortOrder: item.sortOrder,
    ...(item.priceBookItem?.sku?.startsWith("INST-") && item.priceBookItem.imageUrl?.startsWith("/installation/") ? {sku:item.priceBookItem.sku,imageUrl:item.priceBookItem.imageUrl} : {}),
    itemType: item.priceBookItem?.type ?? "SERVICE",
  }));
  if (hasHolidayLighting) {
    lineItems = lineItems.filter((item) => !isRedundantHolidayInstallationLine(item));
  }

  // Correct permanent-lighting estimates created before permanent installations
  // were separated from the seasonal recurring-service model.
  const permanentOptionIds = new Set(
    options.filter((option) => option.pricingMode === "permanent").map((option) => option.id)
  );
  lineItems = lineItems.map((item) => {
    if (!item.optionId || !permanentOptionIds.has(item.optionId)) return item;
    const name = item.name.replace(
      /Permanent Holiday Lighting Service/gi,
      "Permanent Holiday Lighting Installation"
    );
    let description = item.description;
    if (description && /yearly recurring service|cancel by paying/i.test(description)) {
      description = "Flat installed price. Permanent lighting materials and professional installation are included.";
    } else if (description && /continue the recurring service/i.test(description)) {
      description = "Covered permanent lighting materials and installation are warranted for life.";
    } else if (description && /maintenance is included with the recurring service/i.test(description)) {
      description = "Covered system maintenance is included under the lifetime warranty.";
    }
    return { ...item, name, description };
  });

  // Older lease estimates inherited the purchased-lights three-year warranty.
  // Keep their customer view accurate without changing non-lease options.
  const leaseOptionIds = new Set(
    options.filter((option) => option.pricingMode === "lease").map((option) => option.id)
  );
  lineItems = lineItems.map((item) =>
    item.optionId &&
    leaseOptionIds.has(item.optionId) &&
    /^3-year parts and labor warranty$/i.test(item.name.trim())
      ? {
          ...item,
          name: "Lifetime parts and labor warranty",
          description:
            "For as long as your lease remains active, if anything goes wrong, we will make it right at no cost to you.",
        }
      : item
  );
  for (const optionId of leaseOptionIds) {
    if (
      lineItems.some(
        (item) => item.optionId === optionId && /parts and labor warranty/i.test(item.name)
      )
    ) {
      continue;
    }
    lineItems.push({
      optionId,
      name: "Lifetime parts and labor warranty",
      description:
        "For as long as your lease remains active, if anything goes wrong, we will make it right at no cost to you.",
      quantity: 1,
      unitPrice: 0,
      unit: "included",
      total: 0,
      sortOrder: 999,
      itemType: "SERVICE",
    });
  }

  // Older holiday estimates stored Buy Lights as one generic row. Present the
  // same parts/labor breakdown as new estimates without exposing per-foot rates.
  const buyOption = options.find(
    (option) => option.letter === "A" || option.label.trim().toLowerCase() === "buy lights"
  );
  const year2LaborTotal =
    typeof meta?.reinstallTotal === "number" && Number.isFinite(meta.reinstallTotal)
      ? meta.reinstallTotal
      : null;
  const legacyBuyItems = buyOption
    ? lineItems.filter((item) => item.optionId === buyOption.id)
    : [];
  if (
    isHolidayLightingQuote &&
    buyOption &&
    year2LaborTotal != null &&
    legacyBuyItems.length === 1 &&
    legacyBuyItems[0]?.name.trim().toLowerCase() === "buy lights"
  ) {
    const legacyItem = legacyBuyItems[0];
    const breakdown = holidayBuyBreakdownLines({
      year1Subtotal: buyOption.subtotal,
      year2LaborTotal,
    });
    lineItems = lineItems.flatMap((item) =>
      item === legacyItem
        ? breakdown.map((line, index) => ({
            optionId: buyOption.id,
            name: line.name,
            description: line.description,
            quantity: 1,
            unitPrice: line.total,
            unit: "each",
            total: line.total,
            sortOrder: index,
            itemType: line.itemType,
          }))
        : [item]
    );
  }

  const discounts = (estimate.discounts ?? []).map((d) => ({
    optionId: d.optionId ?? null,
    label: d.label,
    type: d.type,
    amount: toNumber(d.amount as never),
  }));

  const visit = estimate.visit
    ? {
        id: estimate.visit.id,
        title: estimate.visit.title,
        startAt: estimate.visit.startAt?.toISOString() ?? null,
        endAt: estimate.visit.endAt?.toISOString() ?? null,
        technician: estimate.visit.assignedUser
          ? {
              name: estimate.visit.assignedUser.name,
              photoUrl: estimate.visit.assignedUser.photoUrl,
              title: estimate.visit.assignedUser.title,
            }
          : null,
      }
    : null;

  const acceptance =
    meta?.subscriptionAgreementAcceptance &&
    typeof meta.subscriptionAgreementAcceptance === "object" &&
    !Array.isArray(meta.subscriptionAgreementAcceptance)
      ? (meta.subscriptionAgreementAcceptance as Record<string, unknown>)
      : null;
  const acceptedAgreement =
    acceptance?.agreement &&
    typeof acceptance.agreement === "object" &&
    !Array.isArray(acceptance.agreement)
      ? (acceptance.agreement as HolidaySubscriptionAgreementData)
      : null;
  const optionsWithAgreement = options.map((option, index) => {
    const optionMetadata = holidayMetadataOptions.find((item) => item.letter === option.letter) ??
      holidayMetadataOptions[index];
    if (!isHolidayLightingQuote || !isSeasonalHolidaySubscriptionOption(optionMetadata)) {
      return { ...option, subscriptionAgreement: null };
    }
    const saved =
      acceptedAgreement && acceptedAgreement.selectedOptionId === option.id
        ? acceptedAgreement
        : null;
    return {
      ...option,
      subscriptionAgreement: saved ?? buildHolidaySubscriptionAgreement({
        estimateNumber: estimate.estimateNumber,
        selectedOptionId: option.id,
        optionLabel: option.label,
        optionTotal: option.total,
        optionMetadata,
        lineItems,
        customer: estimate.customer,
        property: estimate.property,
        addressFallback: typeof meta?.address === "string" ? meta.address : null,
        createdAt: estimate.createdAt,
        effectiveAt: estimate.signedAt,
        installationAt: estimate.visit?.startAt,
        promotionalPhotoConsent:
          typeof acceptance?.promotionalPhotoConsent === "boolean"
            ? acceptance.promotionalPhotoConsent
            : true,
      }),
    };
  });

  return {
    id: estimate.id,
    planOffer: estimate.planOffer ? (({name,zones,frequency,amount,terms,version,autoRenew,years})=>({name,zones,frequency,amount,terms,version,autoRenew,years}))(estimate.planOffer as Record<string,unknown>):null,
    estimateNumber: estimate.estimateNumber ?? null,
    publicToken: estimate.publicToken,
    status: estimate.status,
    selectedOptionId: estimate.selectedOptionId ?? options[0]?.id ?? null,
    subtotal: toNumber(estimate.subtotal as never),
    discountTotal: toNumber(estimate.discountTotal as never),
    total: toNumber(estimate.total as never),
    expiresAt: estimate.expiresAt?.toISOString() ?? null,
    signedAt: estimate.signedAt?.toISOString() ?? null,
    signatureBlobUrl: estimate.signatureBlobUrl,
    createdAt: estimate.createdAt.toISOString(),
    depositRequired: estimate.depositRequired ?? false,
    depositType: estimate.depositType ?? null,
    depositAmount:
      estimate.depositAmount != null ? toNumber(estimate.depositAmount as never) : null,
    depositThreshold:
      estimate.company?.deferredVisitDepositThreshold != null
        ? toNumber(estimate.company.deferredVisitDepositThreshold as never)
        : estimate.depositThreshold != null
          ? toNumber(estimate.depositThreshold as never)
          : 1000,
    depositPaidAt: estimate.depositPaidAt?.toISOString() ?? null,
    needsScheduling: estimate.needsScheduling ?? false,
    hasDesign,
    hasHolidayLighting,
    holidayRecurringService,
    holidayPreviewImageUrl,
    holidayPreviewDisclaimer,
    designProjectId: estimate.designProjectId ?? null,
    premiumOptionTotal:
      estimate.premiumOptionTotal != null
        ? toNumber(estimate.premiumOptionTotal as never)
        : null,
    selectedQuoteTier: estimate.selectedQuoteTier ?? null,
    options: optionsWithAgreement,
    lineItems,
    discounts,
    visit,
    warrantyText: estimate.company?.estimateWarrantyText?.trim() || null,
  };
}

export function serializePortalProperty(property: {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  isPrimary: boolean;
  propertyDiagramUrl: string | null;
}) {
  return {
    id: property.id,
    name: property.name,
    address: property.address,
    city: property.city,
    state: property.state,
    zip: property.zip,
    isPrimary: property.isPrimary,
    propertyDiagramUrl: property.propertyDiagramUrl,
  };
}
