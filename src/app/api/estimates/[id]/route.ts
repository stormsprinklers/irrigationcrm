import { installationCompany } from "@/lib/installation/company";
import { canImport, roles } from "@/lib/installation/contract";
import { installationQuote } from "@/lib/installation/quote";
import { isFieldRole } from "@/lib/employees";
import { NextRequest, NextResponse } from "next/server";
import { DepositType, EstimateStatus } from "@prisma/client";
import { forbiddenForFieldRole, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { getEstimateForCompany } from "@/lib/estimates/queries";
import { onEstimateClosed, onEstimateSent, onEstimateStatusChange } from "@/lib/notifications/estimate-followup";
import { prisma } from "@/lib/prisma";
import { toNumber } from "@/lib/visits/totals";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const { id } = await params;
    const estimate = await getEstimateForCompany(user.companyId, id);
    if (!estimate) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const designer = user.companyId === installationCompany() && !user.trueRole &&
      roles.includes(user.role) && (!isFieldRole(user.role) || !!estimate.visit);
    return NextResponse.json({
      ...estimate,
      options: estimate.options.map(option => ({
        ...option,
        canDesignInstallation: designer && canImport(estimate, option),
        installationQuote: installationQuote(estimate, option.id),
      })),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return unauthorizedResponse();
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();

    const { id } = await params;
    const existing = await prisma.estimate.findFirst({
      where: { id, companyId: user.companyId },
      include: {
        company: {
          select: {
            estimateDepositRequired: true,
            estimateDepositType: true,
            estimateDepositAmount: true,
            deferredVisitDepositThreshold: true,
          },
        },
      },
    });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const body = await request.json();
    const newStatus = body.status !== undefined ? (body.status as EstimateStatus) : undefined;

    if (newStatus === EstimateStatus.APPROVED && !existing.signatureBlobUrl) {
      return NextResponse.json(
        { error: "Customer signature is required to approve an estimate" },
        { status: 400 }
      );
    }

    await prisma.estimate.update({
      where: { id },
      data: {
        ...(newStatus !== undefined ? { status: newStatus } : {}),
        ...(newStatus === EstimateStatus.SENT
          ? {
              sentAt: new Date(),
              sentById: existing.sentById ?? user.id,
              sentByAt: existing.sentByAt ?? new Date(),
              depositRequired: existing.company.estimateDepositRequired,
              depositType: existing.company.estimateDepositType,
              depositAmount: existing.company.estimateDepositAmount,
              depositThreshold: existing.company.deferredVisitDepositThreshold,
            }
          : {}),
        ...(body.propertyId !== undefined ? { propertyId: body.propertyId ?? null } : {}),
        ...(body.visitId !== undefined ? { visitId: body.visitId ?? null } : {}),
        ...(body.expiresAt !== undefined ? { expiresAt: body.expiresAt ? new Date(body.expiresAt) : null } : {}),
        ...(body.depositRequired !== undefined ? { depositRequired: Boolean(body.depositRequired) } : {}),
        ...(body.depositType !== undefined ? { depositType: body.depositType as DepositType | null } : {}),
        ...(body.depositAmount !== undefined ? { depositAmount: body.depositAmount ?? null } : {}),
        ...(body.depositThreshold !== undefined
          ? { depositThreshold: Math.max(0, Number(body.depositThreshold)) }
          : {}),
        ...(body.installDurationDays !== undefined
          ? { installDurationDays: Math.max(1, Number(body.installDurationDays) || 4) }
          : {}),
        ...(newStatus === EstimateStatus.APPROVED ? { approvedAt: new Date() } : {}),
        ...(newStatus === EstimateStatus.DECLINED ? { needsScheduling: false } : {}),
      },
    });

    if (newStatus !== undefined && newStatus !== existing.status) {
      void onEstimateStatusChange(id, newStatus).catch(() => {});
      if (newStatus === EstimateStatus.SENT) {
        void onEstimateSent(id, user.companyId).catch(() => {});
      }
      if (newStatus === EstimateStatus.APPROVED) {
        const { advanceCustomerPipeline } = await import("@/lib/customers/pipeline");
        void advanceCustomerPipeline({
          companyId: user.companyId,
          customerId: existing.customerId,
          stage: "CONVERTED",
          value: toNumber(existing.total),
          sourceEntityType: "ESTIMATE",
          sourceEntityId: id,
        }).catch((error) => console.error("Estimate pipeline conversion failed", error));
        const { onReferralEstimateApproved } = await import("@/lib/referrals/conversion");
        void onReferralEstimateApproved({
          companyId: user.companyId,
          estimateId: id,
          customerId: existing.customerId,
        }).catch(() => {});
      }
    }

    if (body.installDurationDays !== undefined) {
      await prisma.visit.updateMany({
        where: { estimateId: id, companyId: user.companyId },
        data: { installDurationDays: Math.max(1, Number(body.installDurationDays) || 4) },
      });
    }

    const estimate = await getEstimateForCompany(user.companyId, id);
    return NextResponse.json(estimate);
  } catch {
    return unauthorizedResponse();
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const fieldDenied = forbiddenForFieldRole(user.role); if (fieldDenied) return fieldDenied;

    const { id } = await params;
    const result = await prisma.estimate.deleteMany({ where: { id, companyId: user.companyId } });
    if (result.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 });
    void onEstimateClosed(id).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch {
    return unauthorizedResponse();
  }
}
