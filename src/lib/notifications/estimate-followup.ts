import { EstimateStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toNumber } from "@/lib/visits/totals";
import { customerEstimateUrl } from "@/lib/company/customer-url";
import { buildEstimateOptionPdfs, pdfEmailAttachment } from "@/lib/pdf/customer-documents";
import { buildNotificationContext } from "./context";
import { cancelPendingJobsForEstimate, scheduleEstimateFollowUpJob } from "./jobs";
import { sendOperationalNotification } from "./send";

export function isEstimateOpenForFollowUp(status: EstimateStatus): boolean {
  return status === EstimateStatus.SENT;
}

async function buildEstimateFollowUpPayload(estimateId: string, companyId: string) {
  const estimate = await prisma.estimate.findFirst({
    where: { id: estimateId, companyId },
    include: {
      customer: { include: { properties: { orderBy: { isPrimary: "desc" }, take: 1 } } },
      company: true,
      property: true,
      visit: true,
    },
  });
  if (!estimate?.customer) return null;

  const estimateUrl = customerEstimateUrl(
    estimate.company,
    estimate.publicToken,
    estimate.id
  );

  const context = buildNotificationContext({
    company: estimate.company,
    customer: estimate.customer,
    visit: estimate.visit
      ? {
          title: estimate.visit.title,
          startAt: estimate.visit.startAt,
          address: estimate.visit.address,
          city: estimate.visit.city,
          state: estimate.visit.state,
          zip: estimate.visit.zip,
        }
      : undefined,
    property: estimate.property ?? estimate.customer.properties[0] ?? undefined,
    estimate: { publicToken: estimate.publicToken },
    estimateUrl,
  });

  return {
    estimate,
    context: {
      ...context,
      estimate_amount: new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
      }).format(toNumber(estimate.total)),
    },
    estimateUrl,
  };
}

export async function notifyEstimateFollowUp(estimateId: string, companyId: string) {
  const payload = await buildEstimateFollowUpPayload(estimateId, companyId);
  if (!payload) return { emailSent: false, smsSent: false, skipped: ["no customer"] };

  const { estimate, context, estimateUrl } = payload;

  let emailAttachments: Array<{ filename: string; contentType: string; content: string }> | undefined;
  try {
    const pdfs = await buildEstimateOptionPdfs(estimate.id, companyId);
    if (pdfs.length) {
      emailAttachments = pdfs.map((pdf) => pdfEmailAttachment(pdf.filename, pdf.buffer));
    }
  } catch (err) {
    console.error("Estimate follow-up PDF failed:", err);
  }

  return sendOperationalNotification({
    companyId,
    event: "ESTIMATE_FOLLOW_UP",
    recipient: {
      customerId: estimate.customerId,
      name: estimate.customer.name,
      email: estimate.customer.email,
      phone: estimate.customer.phone,
    },
    context,
    options: {
      estimateId: estimate.id,
      linkPlaceholders: { estimate: estimateUrl },
      emailAttachments,
    },
  });
}

export async function scheduleEstimateFollowUp(estimateId: string, companyId: string) {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { notifyEstimateFollowUp: true, estimateFollowUpIntervalDays: true },
  });
  if (!company?.notifyEstimateFollowUp) return;

  await cancelPendingJobsForEstimate(estimateId);
  await scheduleEstimateFollowUpJob({
    companyId,
    estimateId,
    delayDays: company.estimateFollowUpIntervalDays,
  });
}

export async function onEstimateSent(estimateId: string, companyId: string) {
  const estimate = await prisma.estimate.findFirst({
    where: { id: estimateId, companyId },
    select: { customerId: true, sentAt: true },
  });
  if (estimate) {
    const { advanceCustomerPipeline } = await import("@/lib/customers/pipeline");
    await advanceCustomerPipeline({
      companyId,
      customerId: estimate.customerId,
      stage: "QUALIFIED",
      occurredAt: estimate.sentAt ?? new Date(),
      leadSource: "Estimate",
    }).catch((error) => console.error("Estimate pipeline qualification failed", error));
  }
  await scheduleEstimateFollowUp(estimateId, companyId);
}

export async function onEstimateClosed(estimateId: string) {
  await cancelPendingJobsForEstimate(estimateId);
}

export async function onEstimateStatusChange(estimateId: string, status: EstimateStatus) {
  if (!isEstimateOpenForFollowUp(status)) {
    await onEstimateClosed(estimateId);
  }
}

export async function processEstimateFollowUpJob(params: {
  jobId: string;
  estimateId: string;
  companyId: string;
}) {
  const estimate = await prisma.estimate.findFirst({
    where: { id: params.estimateId, companyId: params.companyId },
    select: { status: true, expiresAt: true },
  });

  if (!estimate || (estimate.expiresAt && estimate.expiresAt <= new Date()) || !isEstimateOpenForFollowUp(estimate.status)) {
    await prisma.notificationJob.update({
      where: { id: params.jobId },
      data: { processedAt: new Date() },
    });
    return { sent: false, reason: "estimate not open" };
  }

  const company = await prisma.company.findUnique({
    where: { id: params.companyId },
    select: { notifyEstimateFollowUp: true, estimateFollowUpIntervalDays: true },
  });

  if (!company?.notifyEstimateFollowUp) {
    await prisma.notificationJob.update({
      where: { id: params.jobId },
      data: { processedAt: new Date() },
    });
    return { sent: false, reason: "follow-ups disabled" };
  }

  await notifyEstimateFollowUp(params.estimateId, params.companyId);

  await prisma.notificationJob.update({
    where: { id: params.jobId },
    data: { processedAt: new Date() },
  });

  const refreshed = await prisma.estimate.findUnique({
    where: { id: params.estimateId },
    select: { status: true },
  });
  if (refreshed && isEstimateOpenForFollowUp(refreshed.status)) {
    await scheduleEstimateFollowUpJob({
      companyId: params.companyId,
      estimateId: params.estimateId,
      delayDays: company.estimateFollowUpIntervalDays,
    });
  }

  return { sent: true };
}
