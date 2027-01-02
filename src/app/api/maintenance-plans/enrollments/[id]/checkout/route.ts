import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser, forbiddenResponse, unauthorizedResponse, badRequestResponse } from "@/lib/api-auth";
import { getAppBaseUrl } from "@/lib/app-url";
import { ensureStripeCustomer } from "@/lib/customers/stripe";
import { technicianPlanAccess } from "@/lib/maintenance-plans/technician";
import { checkoutPrice, fieldCents, settleFieldCheckout } from "@/lib/maintenance-plans/field-checkout";
import { prisma } from "@/lib/prisma";
import { getStripeClient } from "@/lib/stripe/client";

type Params = {params: Promise<{id: string}>};
const conflict = (error: string) => NextResponse.json({error}, {status: 409});
const result = (active: boolean, url?: string | null) =>
  NextResponse.json({active, url}, {headers: {"Cache-Control": "private, no-store"}});

export async function POST(request: NextRequest, {params}: Params) {
  try {
    const user = await requireSessionUser(request);
    if (user.role !== "TECH") return forbiddenResponse();
    const {id} = await params;
    const row = await prisma.maintenancePlanEnrollment.findFirst({
      where: {id, companyId: user.companyId, soldById: user.id, fieldCheckoutKey: {not: null}, saleEstimateId: null},
      include: {customer: true, template: {include: {addons: true}}},
    });
    if (!row || !await technicianPlanAccess(user, row.customerId)) return forbiddenResponse();
    if (row.status === "ACTIVE") return result(true);
    if (row.status !== "DRAFT") return conflict("Refresh this enrollment.");
    const body = await request.json();
    const stripe = getStripeClient();
    let key = row.fieldCheckoutKey!;
    if (row.fieldCheckoutId) {
      const session = await stripe.checkout.sessions.retrieve(row.fieldCheckoutId);
      if (session.status === "complete") {
        if (session.payment_status !== "paid") return result(false);
        await settleFieldCheckout(session);
        return result(true);
      }
      if (body.checkOnly === true) return result(false);
      if (session.status === "open" && session.url) return result(false, session.url);
      if (session.status !== "expired") return conflict("Check payment status before continuing.");
      key = randomUUID();
    }
    if (body.checkOnly === true) return result(false);
    if (row.customer.doNotService || !row.template.sourceOptionId ||
        !await prisma.maintenancePlanTemplate.findFirst({where: {
          id: row.template.sourceOptionId, companyId: user.companyId, active: true,
        }})) return conflict("Plan unavailable.");
    const cents = fieldCents(row);
    if (cents < 50 || cents > 99999999) return badRequestResponse("Check the plan amount.");
    if (!row.agreementSignedAt) {
      if (body.revision !== row.updatedAt.toISOString()) return conflict("Refresh and review the current agreement.");
      if (typeof body.signer !== "string" || !body.signer.trim() || body.signer.length > 200 ||
          body.consent !== true || (row.template.termsHtml && !row.template.termsText))
        return badRequestResponse("Customer agreement and signature required.");
    }
    // Compare-and-set before Stripe calls so a second tap cannot sign a different revision.
    const signed = await prisma.maintenancePlanEnrollment.update({
      where: {id, companyId: user.companyId, updatedAt: row.updatedAt, status: "DRAFT"},
      data: {fieldCheckoutKey: key, fieldCheckoutId: null, agreementSignedAt: row.agreementSignedAt ?? new Date(),
        agreementSigner: row.agreementSigner ?? body.signer.trim()},
    });
    const customer = signed.stripeCustomerId ?? await ensureStripeCustomer(row.customer, user.companyId);
    if (!customer) return conflict("Card checkout unavailable.");
    const price = checkoutPrice(row.billingFrequency, row.template.name, cents);
    const metadata = {purpose: "field_plan", companyId: user.companyId, enrollmentId: id};
    const returnPage = getAppBaseUrl(request.nextUrl.origin) + "/plan-return.html";
    const session = await stripe.checkout.sessions.create({
      customer, mode: price.recurring ? "subscription" : "payment", metadata,
      payment_method_types: ["card"], line_items: [{quantity: 1, price_data: price}],
      ...(price.recurring ? {subscription_data: {metadata}} : {payment_intent_data: {metadata}}),
      success_url: returnPage, cancel_url: returnPage,
    }, {idempotencyKey: "field-plan-" + key});
    await prisma.maintenancePlanEnrollment.update({
      where: {id, fieldCheckoutKey: key, status: "DRAFT"},
      data: {stripeCustomerId: customer, fieldCheckoutId: session.id},
    });
    if (!session.url) return conflict("Refresh the plan to check payment.");
    return result(false, session.url);
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    if ((error as {status?: number})?.status === 403) return forbiddenResponse();
    return conflict("Could not confirm payment. Refresh the plan before retrying.");
  }
}
