import type Stripe from "stripe";
import type { BillingFrequency } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getStripeClient } from "@/lib/stripe/client";
import { activateEnrollment } from "./queries";
import { addYears, computePeriodAmount } from "./billing";

export function checkoutPrice(frequency: BillingFrequency, name: string, cents: number): Stripe.Checkout.SessionCreateParams.LineItem.PriceData {
  const price = { currency: "usd", product_data: { name }, unit_amount: cents };
  switch (frequency) {
    case "MONTHLY": return { ...price, recurring: {interval: "month"} };
    case "QUARTERLY": return { ...price, recurring: {interval: "month", interval_count: 3} };
    case "ANNUAL": return { ...price, recurring: {interval: "year"} };
    case "MULTI_YEAR_UPFRONT": return price;
  }
}

export function fieldCents(row: {
  template: {basePrice: unknown; durationYears: number | null; addons: {id: string; price: unknown}[]};
  selectedAddonIds: string[]; billingFrequency: BillingFrequency;
}) {
  const annual = row.template.addons.reduce((sum, a) =>
    sum + (row.selectedAddonIds.includes(a.id) ? Number(a.price) : 0), Number(row.template.basePrice));
  return Math.round(100 * computePeriodAmount(annual, row.billingFrequency, row.template.durationYears));
}

export function fieldPaymentMatches(session: Stripe.Checkout.Session, row: {
  id: string; companyId: string; fieldCheckoutId: string | null; stripeCustomerId: string | null;
  agreementSignedAt: Date | null; billingFrequency: BillingFrequency;
}, cents: number) {
  return session.status === "complete" && session.payment_status === "paid" && session.currency === "usd" &&
    cents > 0 && session.amount_total === cents && session.id === row.fieldCheckoutId &&
    session.metadata?.purpose === "field_plan" && session.metadata.enrollmentId === row.id &&
    session.metadata.companyId === row.companyId && !!row.agreementSignedAt &&
    !!row.stripeCustomerId && session.customer === row.stripeCustomerId &&
    session.mode === (row.billingFrequency === "MULTI_YEAR_UPFRONT" ? "payment" : "subscription");
}

function ref(value: string | {id: string} | null | undefined) {
  return typeof value === "string" ? value : value?.id ?? null;
}

// Invoked by the verified Stripe webhook or a server-side retrieval on app return.
export async function settleFieldCheckout(session: Stripe.Checkout.Session) {
  const row = await prisma.maintenancePlanEnrollment.findUnique({
    where: { fieldCheckoutId: session.id }, include: {template: {include: {addons: true}}},
  });
  if (!row || !row.fieldCheckoutKey || !fieldPaymentMatches(session, row, fieldCents(row)))
    throw new Error("Unmatched field checkout");
  if (row.status === "ACTIVE") return;
  if (row.status !== "DRAFT") throw new Error("Unexpected enrollment status");
  const stripe = getStripeClient();
  const subscriptionId = ref(session.subscription);
  const invoiceId = ref(session.invoice);
  let paymentIntentId = ref(session.payment_intent);
  let paymentMethodId: string | null;
  let startedAt: Date, periodEnd: Date;
  if (session.mode === "subscription") {
    if (!subscriptionId || !invoiceId) throw new Error("Missing subscription");
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    const invoice = await stripe.invoices.retrieve(invoiceId);
    const period = invoice.lines.data[0]?.period;
    if (ref(sub.customer) !== row.stripeCustomerId || sub.status !== "active" ||
        invoice.status !== "paid" || invoice.amount_paid !== session.amount_total ||
        ref(invoice.customer) !== row.stripeCustomerId || !period) throw new Error("Unpaid subscription");
    startedAt = new Date(period.start * 1000);
    periodEnd = new Date(period.end * 1000);
    paymentMethodId = ref(sub.default_payment_method);
    paymentIntentId = ref((invoice as Stripe.Invoice & {payment_intent?: string}).payment_intent);
    if (!row.autoRenew) {
      const end = addYears(startedAt, row.template.durationYears ?? 1);
      await stripe.subscriptions.update(subscriptionId, {
        cancel_at: Math.floor(+end / 1000), proration_behavior: "none",
      }, {idempotencyKey: "field-term-" + row.id});
    }
  } else {
    if (!paymentIntentId || subscriptionId) throw new Error("Missing upfront payment");
    const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (intent.status !== "succeeded" || intent.amount_received !== session.amount_total ||
        ref(intent.customer) !== row.stripeCustomerId) throw new Error("Unpaid plan");
    paymentMethodId = ref(intent.payment_method);
    startedAt = new Date(intent.created * 1000);
    periodEnd = addYears(startedAt, row.template.durationYears ?? 1);
  }
  await activateEnrollment(row.companyId, row.id, {
    checkoutId: session.id, subscriptionId, invoiceId, paymentIntentId, paymentMethodId,
    startedAt, periodEnd, cents: fieldCents(row),
  });
}
