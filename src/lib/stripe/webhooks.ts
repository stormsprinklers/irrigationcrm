import type Stripe from "stripe";
import { recordInvoicePayment } from "@/lib/invoices/record-payment";
import { recordMaintenanceInvoicePayment } from "@/lib/maintenance-plans/discounts";
import {
  applyCombinedInvoicePayment,
  applyPaidCheckoutSession,
  confirmCheckoutSession,
} from "@/lib/stripe/confirm-checkout";
import { parseCombinedInvoiceMetadata } from "@/lib/invoices/combined-payment";
import { prisma } from "@/lib/prisma";

type InvoiceWithSubscription = Stripe.Invoice & {
  subscription?: string | Stripe.Subscription | null;
  payment_intent?: string | Stripe.PaymentIntent | null;
  parent?: {
    subscription_details?: {
      subscription?: string | Stripe.Subscription | null;
    };
  };
};

function getSubscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const inv = invoice as InvoiceWithSubscription;
  if (typeof inv.subscription === "string") return inv.subscription;
  if (inv.subscription && typeof inv.subscription === "object") return inv.subscription.id;
  const parentSub = inv.parent?.subscription_details?.subscription;
  if (typeof parentSub === "string") return parentSub;
  if (parentSub && typeof parentSub === "object") return parentSub.id;
  return null;
}

function getPaymentIntentIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const inv = invoice as InvoiceWithSubscription;
  if (typeof inv.payment_intent === "string") return inv.payment_intent;
  if (inv.payment_intent && typeof inv.payment_intent === "object") return inv.payment_intent.id;
  return null;
}

function getPaymentIntentId(session: Stripe.Checkout.Session): string | null {
  if (typeof session.payment_intent === "string") return session.payment_intent;
  return session.payment_intent?.id ?? null;
}

export async function handleCheckoutSessionCompleted(session: Stripe.Checkout.Session) {
  if (session.metadata?.purpose === "field_plan") {
    if (session.payment_status === "paid") {
      const { settleFieldCheckout } = await import("@/lib/maintenance-plans/field-checkout");
      await settleFieldCheckout(session);
    }
    return;
  }
  if (
    session.mode === "setup" &&
    session.metadata?.purpose === "estimate_pay_later" &&
    session.metadata.estimateId
  ) {
    const estimate = await prisma.estimate.findFirst({
      where: {
        id: session.metadata.estimateId,
        ...(session.metadata.companyId ? { companyId: session.metadata.companyId } : {}),
        ...(session.metadata.customerId ? { customerId: session.metadata.customerId } : {}),
        signedAt: { not: null },
        status: { in: ["SENT", "APPROVED"] },
      },
      select: { id: true },
    });
    if (estimate) {
      const { finalizeEstimateApprovalWithCard } = await import("@/lib/estimates/booking");
      await finalizeEstimateApprovalWithCard(estimate.id);
    }
    return;
  }
  await applyPaidCheckoutSession(session);
}

export async function handleCheckoutSessionAsyncPaymentSucceeded(session: Stripe.Checkout.Session) {
  await handleCheckoutSessionCompleted(session);
}

export async function handlePaymentIntentSucceeded(paymentIntent: Stripe.PaymentIntent) {
  const combined = parseCombinedInvoiceMetadata(paymentIntent.metadata);
  const amount = (paymentIntent.amount_received ?? paymentIntent.amount ?? 0) / 100;
  if (amount <= 0) return;

  if (combined) {
    await applyCombinedInvoicePayment({
      companyId: combined.companyId,
      planned: combined.planned,
      amountPaid: amount,
      paymentIntentId: paymentIntent.id,
    });
    return;
  }

  const invoiceId = paymentIntent.metadata?.invoiceId;
  if (!invoiceId) return;

  await recordInvoicePayment({
    invoiceId,
    amount,
    stripePaymentIntentId: paymentIntent.id,
  });
}

export async function handlePaymentIntentPaymentFailed(paymentIntent: Stripe.PaymentIntent) {
  const invoiceId = paymentIntent.metadata?.invoiceId;
  if (!invoiceId) return;

  const amount = (paymentIntent.amount ?? 0) / 100;
  const { handleInvoicePaymentFailure } = await import("@/lib/notifications/payment-events");
  await handleInvoicePaymentFailure({
    invoiceId,
    amount: amount > 0 ? amount : null,
    stripePaymentIntentId: paymentIntent.id,
  });
}

export async function handleCheckoutSessionAsyncPaymentFailed(session: Stripe.Checkout.Session) {
  const invoiceId = session.metadata?.invoiceId;
  if (!invoiceId) return;

  const amount = session.amount_total != null ? session.amount_total / 100 : null;
  const { handleInvoicePaymentFailure } = await import("@/lib/notifications/payment-events");
  await handleInvoicePaymentFailure({
    invoiceId,
    amount,
    stripePaymentIntentId: getPaymentIntentId(session),
  });
}

export async function handleCheckoutSessionById(sessionId: string) {
  return confirmCheckoutSession(sessionId);
}

export async function handleInvoicePaid(invoice: Stripe.Invoice) {
  const subscriptionId = getSubscriptionIdFromInvoice(invoice);
  if (!subscriptionId) return;

  const enrollment = await prisma.maintenancePlanEnrollment.findFirst({
    where: { stripeSubscriptionId: subscriptionId },
  });
  if (!enrollment) return;

  const paymentIntentId = getPaymentIntentIdFromInvoice(invoice);

  const amount = (invoice.amount_paid ?? 0) / 100;
  if (amount <= 0) return;

  const range=invoice.lines.data[0]?.period;
  if(!range||!invoice.id)return;
  const periodStart=new Date(range.start*1000);
  const periodEnd=new Date(range.end*1000);
  await prisma.$transaction(async tx=>{
    const seen=await tx.maintenancePlanBillingPeriod.findUnique({where:{stripeInvoiceId:invoice.id}});
    if(seen?.status==="PAID")return;
    const open=seen??await tx.maintenancePlanBillingPeriod.findFirst({
      where:{enrollmentId:enrollment.id,stripeInvoiceId:null,status:{in:["PENDING","DUE","FAILED"]},
        periodStart:{lt:periodEnd},periodEnd:{gt:periodStart}},
      orderBy:{dueDate:"asc"}
    });
    const data={enrollmentId:enrollment.id,stripeInvoiceId:invoice.id,periodStart,periodEnd,dueDate:periodStart,amount};
    const period=open?await tx.maintenancePlanBillingPeriod.update({where:{id:open.id},data}):
      await tx.maintenancePlanBillingPeriod.create({data});
    await recordMaintenanceInvoicePayment({
      companyId:enrollment.companyId,customerId:enrollment.customerId,enrollmentId:enrollment.id,
      billingPeriodId:period.id,amount,stripePaymentIntentId:paymentIntentId
    },tx);
    await tx.maintenancePlanEnrollment.updateMany({where:{id:enrollment.id,OR:[{nextBillingDate:null},{nextBillingDate:{lt:periodEnd}}]},data:{nextBillingDate:periodEnd}});
  },{isolationLevel:"Serializable",timeout:20000});
}

export async function handleInvoicePaymentFailed(invoice: Stripe.Invoice) {
  const subscriptionId = getSubscriptionIdFromInvoice(invoice);
  if (!subscriptionId) return;

  const enrollment = await prisma.maintenancePlanEnrollment.findFirst({
    where: { stripeSubscriptionId: subscriptionId },
  });
  if (!enrollment) return;

  const range=invoice.lines.data[0]?.period;
  if(!range||!invoice.id)return;
  const start=new Date(range.start*1000),end=new Date(range.end*1000);
  await prisma.$transaction(async tx=>{
    if(await tx.maintenancePlanBillingPeriod.findUnique({where:{stripeInvoiceId:invoice.id}}))return;
    const existing=await tx.maintenancePlanBillingPeriod.findFirst({where:{
      enrollmentId:enrollment.id,stripeInvoiceId:null,status:{in:["DUE","PENDING","FAILED"]},periodStart:{lt:end},periodEnd:{gt:start}
    }});
    const data={stripeInvoiceId:invoice.id,status:"FAILED" as const};
    if(existing)await tx.maintenancePlanBillingPeriod.update({where:{id:existing.id},data});
    else await tx.maintenancePlanBillingPeriod.create({data:{...data,enrollmentId:enrollment.id,periodStart:start,periodEnd:end,dueDate:start,amount:invoice.amount_due/100}});
  },{isolationLevel:"Serializable"});
}

export async function handleSubscriptionUpdated(subscription: Stripe.Subscription) {
  const periodEnd = subscription.items?.data[0]?.current_period_end;
  await prisma.maintenancePlanEnrollment.updateMany({
    where: { stripeSubscriptionId: subscription.id },
    data: {
      nextBillingDate: periodEnd ? new Date(periodEnd * 1000) : undefined,
    },
  });
}

export async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  await prisma.maintenancePlanEnrollment.updateMany({
    where: { stripeSubscriptionId: subscription.id, status: { not: "CANCELLED" } },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      cancellationReason: "Stripe subscription cancelled",
    },
  });
}
