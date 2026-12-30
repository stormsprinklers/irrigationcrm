import { holidayVisitPlan } from "@/lib/holiday-lighting/visit-plan";
import { isHolidayLightingCompany } from "@/lib/company/industry";
import { addDays } from "date-fns";
import { DepositType, Division, EstimateStatus, VisitStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toNumber } from "@/lib/visits/totals";
import { sendSupplierPartsList } from "@/lib/design/supplier-email";
import { attachEstimateInvoicesToVisit } from "@/lib/estimates/attach-invoices-to-visit";

export function computeDepositAmount(estimate: {
  total: unknown;
  depositType: DepositType | null;
  depositAmount: unknown | null;
  depositThreshold: unknown;
  depositRequired: boolean;
}) {
  if (!estimate.depositRequired) return 0;
  const total = toNumber(estimate.total);
  const threshold = Math.max(0, toNumber(estimate.depositThreshold));
  if (total <= threshold) return 0;
  if (estimate.depositType === DepositType.PERCENT && estimate.depositAmount != null) {
    return Math.round(total * (toNumber(estimate.depositAmount) / 100) * 100) / 100;
  }
  if (estimate.depositType === DepositType.FIXED && estimate.depositAmount != null) {
    return toNumber(estimate.depositAmount);
  }
  return Math.round(total * 0.5 * 100) / 100;
}

/** Amount collected when a customer chooses "Pay now" during approval.
 * Use the configured deposit when one applies; otherwise collect the estimate total. */
export function computeApprovalPaymentAmount(estimate: Parameters<typeof computeDepositAmount>[0]) {
  const deposit = computeDepositAmount(estimate);
  return deposit > 0 ? deposit : Math.max(0, toNumber(estimate.total));
}

async function runNewApprovalSideEffects(estimate: {
  id: string;
  companyId: string;
  customerId: string;
  total: unknown;
  approvedAt?: Date | null;
}) {
  const { advanceCustomerPipeline } = await import("@/lib/customers/pipeline");
  await advanceCustomerPipeline({
    companyId: estimate.companyId,
    customerId: estimate.customerId,
    stage: "CONVERTED",
    occurredAt: estimate.approvedAt ?? new Date(),
    value: toNumber(estimate.total),
    sourceEntityType: "ESTIMATE",
    sourceEntityId: estimate.id,
  }).catch((error) => console.error("Estimate pipeline conversion failed", error));

  const { onEstimateClosed } = await import("@/lib/notifications/estimate-followup");
  await onEstimateClosed(estimate.id).catch(() => {});

  const { onReferralEstimateApproved } = await import("@/lib/referrals/conversion");
  await onReferralEstimateApproved({
    companyId: estimate.companyId,
    estimateId: estimate.id,
    customerId: estimate.customerId,
  }).catch(() => {});
}

/** Finish approval after Stripe confirms a saved card. No charge is recorded. */
export async function finalizeEstimateApprovalWithCard(estimateId: string) {
  const existing = await prisma.estimate.findUnique({ where: { id: estimateId } });
  if (
    !existing?.signedAt ||
    (existing.status !== EstimateStatus.SENT && existing.status !== EstimateStatus.APPROVED)
  ) {
    return null;
  }

  const becameApproved = existing.status !== EstimateStatus.APPROVED;
  const estimate = await prisma.estimate.update({
    where: { id: estimateId },
    data: {
      status: EstimateStatus.APPROVED,
      approvedAt: existing.approvedAt ?? new Date(),
      needsScheduling: true,
    },
  });

  if (becameApproved) await runNewApprovalSideEffects(estimate);
  return estimate;
}

export async function createInstallVisitFromEstimate(estimateId: string) {
  const estimate = await prisma.estimate.findUnique({
    where: { id: estimateId },
    include: {
      customer: true,
      property: true,
      lineItems: { orderBy: { sortOrder: "asc" } },
    },
  });
  if (!estimate) return null;

  const existing = await prisma.visit.findFirst({
    where: { companyId: estimate.companyId, estimateId: estimate.id },
  });
  if (existing) {
    await attachEstimateInvoicesToVisit({
      companyId: estimate.companyId,
      estimateId: estimate.id,
      visitId: existing.id,
    });
    return existing;
  }

  const serviceArea = await prisma.serviceArea.findFirst({
    where: { companyId: estimate.companyId },
    orderBy: { createdAt: "asc" },
  });
  if (!serviceArea) return null;

  const durationDays = estimate.installDurationDays ?? 4;
  const startAt = addDays(new Date(), 7);
  const endAt = addDays(startAt, durationDays);

  const installation = estimate.lineItems.some(item=>item.id.startsWith("install-line-"));
  const approvedOption = estimate.selectedOptionId ? await prisma.estimateOption.findFirst({where: {id: estimate.selectedOptionId, estimateId: estimate.id}, select: {letter: true}}) : null;
  const holiday = isHolidayLightingCompany(await prisma.company.findUnique({where: {id: estimate.companyId}})) || (estimate.designExportMetadata as {source?: string} | null)?.source === "holiday-lighting-quote";
  const visit = await prisma.visit.create({
    data: {
      companyId: estimate.companyId,
      customerId: estimate.customerId,
      propertyId: estimate.propertyId,
      title: holiday ? "Holiday lighting appointment" : `Install — ${estimate.customer.name}`,
      startAt,
      endAt,
      division: holiday ? Division.HOLIDAY_LIGHTS : Division.INSTALL,
      serviceAreaId: serviceArea.id,
      status: VisitStatus.UNSCHEDULED,
      address: estimate.property?.address ?? estimate.customer.address ?? null,
      city: estimate.property?.city ?? estimate.customer.city ?? null,
      state: estimate.property?.state ?? estimate.customer.state ?? null,
      zip: estimate.property?.zip ?? estimate.customer.zip ?? null,
      designProjectId: estimate.designProjectId,
      designVersionId: estimate.designVersionId,
      designExportMetadata: holidayVisitPlan(estimate.designExportMetadata, approvedOption?.letter) ?? estimate.designExportMetadata ?? undefined,
      installDurationDays: durationDays,
      estimateId: estimate.id,
      lineItems: {
        create: estimate.lineItems.filter(item=>!installation || !item.optionId || !estimate.selectedOptionId || item.optionId===estimate.selectedOptionId).map((item, index) => ({
          ...(installation?{priceBookItemId:item.priceBookItemId}:{}),
          name: item.name,
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          total: item.total,
          sortOrder: index,
        })),
      },
    },
  });

  await attachEstimateInvoicesToVisit({
    companyId: estimate.companyId,
    estimateId: estimate.id,
    visitId: visit.id,
  });

  return visit;
}

export async function finalizeEstimateBooking(estimateId: string) {
  const existing = await prisma.estimate.findUnique({ where: { id: estimateId } });
  if (!existing) return null;
  const becameApproved = Boolean(
    existing.signedAt && existing.status === EstimateStatus.SENT
  );
  const estimate = await prisma.estimate.update({
    where: { id: estimateId },
    data: {
      ...(becameApproved
        ? { status: EstimateStatus.APPROVED, approvedAt: existing.approvedAt ?? new Date() }
        : {}),
      needsScheduling: true,
      depositPaidAt: new Date(),
    },
    include: { company: true },
  });

  await createInstallVisitFromEstimate(estimateId);

  if (estimate.company.supplierPartsAutoSend && estimate.company.supplierEmail) {
    await sendSupplierPartsList(estimateId).catch((err) => {
      console.error("Supplier parts email failed:", err);
    });
  }

  if (becameApproved) await runNewApprovalSideEffects(estimate);

  return estimate;
}
