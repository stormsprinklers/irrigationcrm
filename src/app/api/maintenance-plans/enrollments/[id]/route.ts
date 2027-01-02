import { technicianPlanAccess, technicianEnrollment } from "@/lib/maintenance-plans/technician";
import { NextRequest, NextResponse } from "next/server";
import type { BillingFrequency, UserRole } from "@prisma/client";
import { badRequestResponse, forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { getEnrollment } from "@/lib/maintenance-plans/queries";
import { canManageEnrollments, canReadCustomerPlans } from "@/lib/maintenance-plans/permissions";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    if (!canReadCustomerPlans(user.role)) return forbiddenResponse();

    const { id } = await params;
    const enrollment = await getEnrollment(user.companyId, id);
    if (!enrollment) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (user.role === "TECH") {
      const expiresAt = await technicianPlanAccess(user, enrollment.customer.id);
      if (!expiresAt) return forbiddenResponse();
      const draft = await prisma.maintenancePlanEnrollment.findFirst({
        where: { id, companyId: user.companyId, customerId: enrollment.customer.id, soldById: user.id,
          status: "DRAFT", fieldCheckoutKey: {not: null}, saleEstimateId: null },
        select: { updatedAt: true, agreementSignedAt: true, template: { select: { durationType: true, termsHtml: true, cancellationNoticeDays: true } } },
      });
      const review = draft ? {
        fieldRevision: draft.updatedAt.toISOString(), fieldSigned: !!draft.agreementSignedAt,
        paymentAmount: enrollment.paymentAmount, zoneCount: enrollment.zoneCount,
        addonNames: enrollment.selectedAddons.map(a => a.name),
        durationYears: draft.template.durationType === "FIXED_TERM" ? enrollment.template.durationYears ?? 1 : null,
        terms: enrollment.template.termsText || (draft.template.termsHtml ? null : enrollment.template.name),
        cancellationNoticeDays: draft.template.cancellationNoticeDays,
        cancellationFeeType: enrollment.template.cancellationFeeType,
        cancellationFeeAmount: enrollment.template.cancellationFeeAmount,
      } : {};
      return NextResponse.json({ ...technicianEnrollment(enrollment), ...review, expiresAt },
        { headers: { "Cache-Control": "private, no-store" } });
    }
    return NextResponse.json(enrollment);
  } catch (error) {
    if ((error as { status?: number })?.status === 403) return forbiddenResponse();
    return unauthorizedResponse();
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    if (!canManageEnrollments(user.role as UserRole)) return forbiddenResponse();

    const { id } = await params;
    const existing = await prisma.maintenancePlanEnrollment.findFirst({
      where: { id, companyId: user.companyId },
      include: { template: true },
    });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (existing.status === "CANCELLED") {
      return badRequestResponse("Cancelled enrollments cannot be updated");
    }

    if (existing.fieldCheckoutKey) return badRequestResponse("Field checkout terms cannot be changed");
    if(existing.agreementSignedAt)return badRequestResponse("Signed terms cannot be edited");
    const body = await request.json();

    const updatingCoreFields =
      body.billingFrequency !== undefined ||
      body.startDate !== undefined ||
      body.autoRenew !== undefined ||
      body.propertyId !== undefined;
    const updatingAddonsOnly =
      body.selectedAddonIds !== undefined && !updatingCoreFields;

    // Full edits stay draft/sent-only; add-on remove/adjust is allowed on active plans.
    if (updatingCoreFields && existing.status !== "DRAFT" && existing.status !== "SENT") {
      return badRequestResponse("Only draft or sent enrollments can be updated");
    }
    if (!updatingAddonsOnly && !updatingCoreFields && body.selectedAddonIds === undefined) {
      return badRequestResponse("No changes provided");
    }

    if (body.billingFrequency !== undefined) {
      const frequency = body.billingFrequency as BillingFrequency;
      if (!existing.template.allowedBillingFrequencies.includes(frequency)) {
        return badRequestResponse("billingFrequency is not allowed for this template");
      }
    }

    if (body.selectedAddonIds !== undefined) {
      if (!Array.isArray(body.selectedAddonIds)) {
        return badRequestResponse("selectedAddonIds must be an array");
      }
      const ids = body.selectedAddonIds.map((v: unknown) => String(v));
      if (ids.length) {
        const addonCount = await prisma.maintenancePlanAddon.count({
          where: {
            templateId: existing.templateId,
            id: { in: ids },
          },
        });
        if (addonCount !== ids.length) {
          return badRequestResponse("One or more selected addons are invalid");
        }
      }
      body.selectedAddonIds = ids;
    }

    await prisma.maintenancePlanEnrollment.update({
      where: { id },
      data: {
        ...(body.billingFrequency !== undefined
          ? { billingFrequency: body.billingFrequency as BillingFrequency }
          : {}),
        ...(body.startDate !== undefined ? { startDate: new Date(body.startDate) } : {}),
        ...(body.autoRenew !== undefined ? { autoRenew: Boolean(body.autoRenew) } : {}),
        ...(body.selectedAddonIds !== undefined ? { selectedAddonIds: body.selectedAddonIds } : {}),
        ...(body.propertyId !== undefined ? { propertyId: body.propertyId } : {}),
      },
    });

    const enrollment = await getEnrollment(user.companyId, id);
    return NextResponse.json(enrollment);
  } catch {
    return unauthorizedResponse();
  }
}
