import { listPage } from "@/lib/list-page";
import { EnrollmentStatus } from "@prisma/client";
import { zonedDateInputValue, resolveCompanyTimezone } from "@/lib/datetime/zoned";
import { validFields, requestError } from "@/lib/request-error";
import { randomUUID } from "node:crypto";
import { technicianPlanAccess, technicianEnrollment } from "@/lib/maintenance-plans/technician";
import {freezeOption} from "@/lib/maintenance-plans/options";
import { NextRequest, NextResponse } from "next/server";
import type { BillingFrequency, UserRole } from "@prisma/client";
import { badRequestResponse, forbiddenResponse, requireSessionUser } from "@/lib/api-auth";
import { getAppBaseUrl } from "@/lib/app-url";
import { requireCardOnFileOrSetupUrl } from "@/lib/customers/stripe";
import { requireCompanyMaintenancePlans } from "@/lib/maintenance-plans/feature";
import { getEnrollment, listEnrollments } from "@/lib/maintenance-plans/queries";
import { canManageEnrollments, canReadCustomerPlans } from "@/lib/maintenance-plans/permissions";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (!canReadCustomerPlans(user.role)) return forbiddenResponse();
    await requireCompanyMaintenancePlans(user.companyId);

    const { searchParams } = request.nextUrl;
    const customerId = searchParams.get("customerId");
    const expiresAt = user.role === "TECH" ? await technicianPlanAccess(user, customerId) : null;
    if (user.role === "TECH" && !expiresAt) return forbiddenResponse();
    const paging = listPage(searchParams, Object.values(EnrollmentStatus));
    if (!paging) return badRequestResponse("Invalid status or page");
    const {rows: enrollments, total} = await listEnrollments(user.companyId, { ...paging,
      customerId: customerId ?? undefined,
      propertyId: searchParams.get("propertyId") ?? undefined,
      status: searchParams.get("status") ?? undefined,
    });

    if (user.role === "TECH") {
      return NextResponse.json({ enrollments: enrollments.map(technicianEnrollment), total, expiresAt },
        { headers: { "Cache-Control": "private, no-store" } });
    }
    return NextResponse.json({ enrollments, total });
  } catch (error) {
    if (error instanceof Error && error.message.includes("disabled")) {
      return forbiddenResponse(error.message);
    }
    return requestError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    const field = user.role === "TECH";
    if (!field && !canManageEnrollments(user.role as UserRole)) return forbiddenResponse();
    await requireCompanyMaintenancePlans(user.companyId);

    const body = await request.json();
    if (!validFields(body, ["propertyId", "customerId", "templateId", "billingFrequency", "startDate"])) {
      return badRequestResponse("Invalid enrollment details");
    }
    if (body.startDate != null && (!Number.isFinite(Date.parse(body.startDate)) ||
        !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(body.startDate) ||
        new Date(body.startDate.slice(0,10)).toISOString().slice(0,10) !== body.startDate.slice(0,10))) {
      return badRequestResponse("Invalid plan start date");
    }
    if (body.autoRenew != null && typeof body.autoRenew !== "boolean") return badRequestResponse("Invalid renewal option");
    if (field && (typeof body.customerId !== "string" || typeof body.propertyId !== "string" ||
        typeof body.templateId !== "string" || typeof body.billingFrequency !== "string" ||
        !Array.isArray(body.selectedAddonIds) || !body.selectedAddonIds.every((id: unknown) => typeof id === "string") ||
        !await technicianPlanAccess(user, body.customerId))) return forbiddenResponse();
    if (!body.customerId) return badRequestResponse("customerId is required");
    if (!body.propertyId) return badRequestResponse("propertyId is required");
    if (!body.templateId) return badRequestResponse("templateId is required");

    const [customer, property, template] = await Promise.all([
      prisma.customer.findFirst({ where: { id: body.customerId, companyId: user.companyId } }),
      prisma.customerProperty.findFirst({
        where: { id: body.propertyId, companyId: user.companyId, customerId: body.customerId },
      }),
      prisma.maintenancePlanTemplate.findFirst({
        where: { id: body.templateId, companyId: user.companyId,active:true,sourceOptionId:null },
      }),
    ]);

    if (!customer) return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    if (!property) return NextResponse.json({ error: "Property not found" }, { status: 404 });
    if (!template) return NextResponse.json({ error: "Template not found" }, { status: 404 });

    const zoneCount=body.zoneCount??template.includedZones;
    if(!Number.isInteger(zoneCount)||zoneCount<1||zoneCount>10000)return badRequestResponse("Enter a valid zone count");
    const billingFrequency = (body.billingFrequency as BillingFrequency) ?? "ANNUAL";
    if (!template.allowedBillingFrequencies.includes(billingFrequency)) {
      return badRequestResponse("billingFrequency is not allowed for this template");
    }

    if (body.selectedAddonIds !== undefined && (!Array.isArray(body.selectedAddonIds) ||
        body.selectedAddonIds.some((id: unknown) => typeof id !== "string" || !id || id.length > 128))) {
      return badRequestResponse("Invalid selected addons");
    }
    const selectedAddonIds: string[] = body.selectedAddonIds ?? [];
    if (selectedAddonIds.length > 0) {
      const addonCount = await prisma.maintenancePlanAddon.count({
        where: { templateId: template.id, id: { in: selectedAddonIds }, active: true },
      });
      if (addonCount !== selectedAddonIds.length) {
        return badRequestResponse("One or more selected addons are invalid");
      }
    }

    if (field) {
      if (customer.doNotService) return forbiddenResponse();
      // Concurrent submissions for one property must not start two checkouts.
      const draft = await prisma.$transaction(async tx => {
        const current = await tx.maintenancePlanEnrollment.findMany({
          where: { companyId: user.companyId, propertyId: property.id, status: { notIn: ["EXPIRED", "CANCELLED", "RENEWED"] } },
        });
        if (current.some(e => !e.fieldCheckoutKey || e.soldById !== user.id || e.status !== "DRAFT" || e.agreementSignedAt)) return null;
        // A fresh selection supersedes only this seller's unsigned field drafts.
        for (const old of current) await tx.maintenancePlanEnrollment.update({
          where: { id: old.id, updatedAt: old.updatedAt, agreementSignedAt: null },
          data: { status: "CANCELLED", cancelledAt: new Date() },
        });
        const { copy, ids } = await freezeOption(tx, user.companyId, template.id, zoneCount);
        const addons = await tx.maintenancePlanAddon.findMany({
          where: { templateId: copy.id, active: true, id: { in: selectedAddonIds.map((id: string) => ids.get(id) ?? "") } },
        });
        if (addons.length !== selectedAddonIds.length || !copy.allowedBillingFrequencies.includes(billingFrequency))
          throw new Error("Plan changed");
        return tx.maintenancePlanEnrollment.create({ data: {
          companyId: user.companyId, customerId: customer.id, propertyId: property.id,
          templateId: copy.id, zoneCount, soldById: user.id, status: "DRAFT", fieldCheckoutKey: randomUUID(),
          billingFrequency, selectedAddonIds: addons.map(a => a.id),
          autoRenew: billingFrequency !== "MULTI_YEAR_UPFRONT" && (copy.durationType === "UNTIL_CANCELLED" || copy.autoRenewDefault),
        } });
      }, { isolationLevel: "Serializable", timeout: 15000 });
      if (!draft) return NextResponse.json({ error: "This property already has a plan or pending enrollment. Open it from the customer profile." }, { status: 409 });
      const full = await getEnrollment(user.companyId, draft.id);
      if (!full) return badRequestResponse("Reload customer plans");
      return NextResponse.json(technicianEnrollment(full), {status: 201});
    }

    let startDate: Date;
    if (body.startDate) {
      startDate = new Date(body.startDate);
    } else {
      const org = await prisma.company.findUniqueOrThrow({ where: { id: user.companyId }, select: { timezone: true } });
      startDate = new Date(zonedDateInputValue(new Date(), resolveCompanyTimezone(org.timezone)) + "T00:00:00Z");
    }
    const mobileReturn = body.mobileReturn === true || body.platform === "ios";
    const appUrl = getAppBaseUrl(request.nextUrl.origin);
    const cardCheck = await requireCardOnFileOrSetupUrl({
      customerId: body.customerId,
      companyId: user.companyId,
      appUrl,
      mobileReturn,
      successUrl: mobileReturn
        ? undefined
        : `${appUrl}/customers/${body.customerId}?tab=maintenance&cardSetup=success`,
      cancelUrl: mobileReturn
        ? undefined
        : `${appUrl}/customers/${body.customerId}?tab=maintenance&cardSetup=cancelled`,
    });

    if (!cardCheck.ok) {
      return NextResponse.json(
        {
          error: cardCheck.error,
          code: cardCheck.code,
          setupUrl: cardCheck.setupUrl || null,
          customerId: body.customerId,
        },
        { status: 409 }
      );
    }

    const enrollment = await prisma.$transaction(async tx=>{
      const {copy,ids}=await freezeOption(tx,user.companyId,template.id,zoneCount);
      return tx.maintenancePlanEnrollment.create({
      data: {
        companyId: user.companyId,
        customerId: body.customerId,
        propertyId: body.propertyId,
        templateId: copy.id,zoneCount,soldById:user.id,
        status: "DRAFT",
        billingFrequency,
        startDate,
        autoRenew: body.autoRenew !== undefined ? Boolean(body.autoRenew) : template.autoRenewDefault,
        selectedAddonIds:selectedAddonIds.map((id:string)=>ids.get(id)!),
        stripeCustomerId: cardCheck.stripeCustomerId,
        stripePaymentMethodId: cardCheck.paymentMethodId,
      },
    });
    });

    const full = await getEnrollment(user.companyId, enrollment.id);
    return NextResponse.json(full, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message.includes("disabled")) {
      return forbiddenResponse(error.message);
    }
    if (error instanceof Error && error.message === "Unauthorized") return requestError(error);
    return NextResponse.json({error: "Could not create the enrollment. Refresh customer plans and try again."}, {status: 409});
  }
}
