import {computePeriodAmount} from "./billing";
import type Stripe from "stripe";
import { getStripeClient } from "@/lib/stripe/client";
import type { BillingFrequency } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toNumber } from "@/lib/visits/totals";

const FREQUENCY_LABELS: Record<BillingFrequency, string> = {
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  ANNUAL: "Annual",
  MULTI_YEAR_UPFRONT: "Multi-year upfront",
};

export async function syncTemplateToStripe(templateId: string,addons=0,db=prisma) {
  if (!process.env.STRIPE_SECRET_KEY) return null;

  const template = await db.maintenancePlanTemplate.findUnique({
    where: { id: templateId },
  });
  if (!template) return null;

  const stripe = getStripeClient();
  let productId = template.stripeProductId;

  if (!productId) {
    const product = await stripe.products.create({
      name: template.name,
      description: template.description ?? undefined,
      metadata: { templateId: template.id, companyId: template.companyId },
    },{idempotencyKey:"plan-product-"+template.id});
    productId = product.id;
  }

  const priceIds: Record<string, string> =
    (template.stripePriceIds as Record<string, string> | null) ?? {};

  for (const frequency of template.allowedBillingFrequencies) {
    const cents=Math.round(computePeriodAmount(toNumber(template.basePrice)+addons,frequency,template.durationYears)*100);
    const key=frequency+"-"+cents;
    if(priceIds[key]){priceIds[frequency]=priceIds[key];continue;}

    const unitAmount = cents;
    let recurring: Stripe.PriceCreateParams.Recurring | undefined;

    if (frequency === "MONTHLY") recurring = { interval: "month" };
    else if (frequency === "QUARTERLY") recurring = { interval: "month", interval_count: 3 };
    else if (frequency === "ANNUAL") recurring = { interval: "year" };
    else if (frequency === "MULTI_YEAR_UPFRONT") {
      // One-time multi-year handled at enrollment checkout; skip subscription price
      continue;
    }

    const price = await stripe.prices.create({
      product: productId,
      unit_amount: unitAmount,
      currency: "usd",
      recurring,
      nickname: `${template.name} — ${FREQUENCY_LABELS[frequency]}`,
      metadata: { templateId: template.id, frequency },
    },{idempotencyKey:"plan-price-"+template.id+"-"+key});
    priceIds[key]=price.id;
    priceIds[frequency] = price.id;
  }

  await db.maintenancePlanTemplate.update({
    where: { id: templateId },
    data: { stripeProductId: productId, stripePriceIds: priceIds },
  });

  return { productId, priceIds };
}

export async function createEnrollmentSubscription(params: {
  enrollmentId: string;
  stripeCustomerId: string;
  priceId: string;
  paymentMethodId: string;
  start?:number;cancelAt?:number;
}) {
  const stripe = getStripeClient();

  const subscription = await stripe.subscriptions.create({
    customer: params.stripeCustomerId,
    items: [{ price: params.priceId }],
    metadata: { enrollmentId: params.enrollmentId },
    default_payment_method:params.paymentMethodId,
    payment_behavior:"error_if_incomplete",
    trial_end:params.start,
    cancel_at:params.cancelAt,
    expand:["latest_invoice"],
  },{idempotencyKey:"plan-enrollment-"+params.enrollmentId});

  return subscription;
}
