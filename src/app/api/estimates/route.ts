import { listPage } from "@/lib/list-page";
import { createOnce } from "@/lib/create-request";
import { validFields } from "@/lib/request-error";
import { requestError } from "@/lib/request-error";
import { NextRequest, NextResponse } from "next/server";
import { EstimateStatus } from "@prisma/client";
import { badRequestResponse, requireSessionUser, } from "@/lib/api-auth";
import { allocateEstimateNumber } from "@/lib/estimates/numbering";
import { computeEstimateExpiry, getEstimateForCompany, listEstimates } from "@/lib/estimates/queries";
import { getTemplateLineItemsForEstimate } from "@/lib/price-book/extras";
import { computeLineItemTotal, computeTotals } from "@/lib/visits/totals";
import { prisma } from "@/lib/prisma";
import { createPublicCapability } from "@/lib/security/public-capability";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = request.nextUrl;
    const pagination = listPage(searchParams, [...Object.values(EstimateStatus)]);
    if (!pagination) return NextResponse.json({ error: "Invalid page, status or search" }, { status: 400 });
    const status = searchParams.get("status") as EstimateStatus | null;

    const { rows: estimates, total } = await listEstimates(user.companyId, { ...pagination,
      customerId: searchParams.get("customerId") ?? undefined,
      visitId: searchParams.get("visitId") ?? undefined,
      status: status ?? undefined,
      search: searchParams.get("search") ?? undefined,
    });

    return NextResponse.json({ estimates, total });
  } catch (error) {
    return requestError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser();

    const body = await request.json();
    if (!validFields(body, ["customerId", "propertyId", "visitId", "templateId"]) || !body.customerId) return badRequestResponse("customerId is required");

    const customer = await prisma.customer.findFirst({
      where: { id: body.customerId, companyId: user.companyId },
    });
    if (!customer) return NextResponse.json({ error: "Customer not found" }, { status: 404 });

    const company = await prisma.company.findUnique({ where: { id: user.companyId } });
    if (!company) return NextResponse.json({ error: "Company not found" }, { status: 404 });

    const scope = { companyId: user.companyId, customerId: customer.id };
    if (body.propertyId != null && !await prisma.customerProperty.findFirst({
      where: { ...scope, id: body.propertyId }, select: { id: true },
    })) return badRequestResponse("Invalid property");
    if (body.visitId != null && !await prisma.visit.findFirst({
      where: { ...scope, id: body.visitId }, select: { id: true },
    })) return badRequestResponse("Invalid visit");
    if (body.templateId != null && !await prisma.estimateTemplate.findFirst({
      where: { companyId: user.companyId, id: body.templateId }, select: { id: true },
    })) return badRequestResponse("Invalid template");

    const templateItems = body.templateId
      ? await getTemplateLineItemsForEstimate(user.companyId, body.templateId) : [];
    const result = await createOnce(user, "estimate", request.headers.get("Idempotency-Key"), body, async tx => {
      const expiresAt = computeEstimateExpiry(company.estimateExpiryDays);
      const estimateNumber = await allocateEstimateNumber(user.companyId, tx);

      const estimate = await tx.estimate.create({
        data: {
          ...createPublicCapability(),
          companyId: user.companyId,
          customerId: body.customerId,
          propertyId: body.propertyId ?? null,
          visitId: body.visitId ?? null,
          estimateNumber,
          status: EstimateStatus.DRAFT,
          expiresAt,
          depositRequired: company.estimateDepositRequired,
          depositType: company.estimateDepositType,
          depositAmount: company.estimateDepositAmount,
          depositThreshold: company.deferredVisitDepositThreshold,
        },
      });

      const option = await tx.estimateOption.create({
        data: {
          estimateId: estimate.id,
          letter: null,
          label: "Option",
          sortOrder: 0,
        },
      });

      await tx.estimate.update({
        where: { id: estimate.id },
        data: { selectedOptionId: option.id },
      });

      if (body.templateId) {
        if (templateItems.length > 0) {
          const lineItems = templateItems.map((item, index) => {
            const qty = Number(item.quantity);
            const price = Number(item.unitPrice);
            const total = computeLineItemTotal(qty, price);
            return {
              estimateId: estimate.id,
              optionId: option.id,
              priceBookItemId: item.priceBookItemId,
              name: item.name,
              description: item.description,
              quantity: qty,
              unitPrice: price,
              unit: item.unit || "each",
              total,
              sortOrder: index,
            };
          });
          await tx.estimateLineItem.createMany({ data: lineItems });
          const subtotal = lineItems.reduce((s, i) => s + i.total, 0);
          const totals = computeTotals(subtotal, 0);
          await tx.estimateOption.update({
            where: { id: option.id },
            data: { subtotal: totals.subtotal, discountTotal: totals.discountTotal, total: totals.total },
          });
          await tx.estimate.update({
            where: { id: estimate.id },
            data: { subtotal: totals.subtotal, discountTotal: totals.discountTotal, total: totals.total },
          });
        }
      }
      return estimate.id;
    });
    const full = await getEstimateForCompany(user.companyId, result.id);
    if (!full) return NextResponse.json({ error: "Estimate no longer available" }, { status: 409 });
    return NextResponse.json(full, { status: 201 });
  } catch (error) {
    return requestError(error);
  }
}
