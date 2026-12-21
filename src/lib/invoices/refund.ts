import { sendOperationalNotification } from "@/lib/notifications/send";
import { buildNotificationContext } from "@/lib/notifications/context";
import { refundTotals } from "./refund-totals";
import type { InvoiceStatus, Payment } from "@prisma/client";
import { getInvoiceForCompany } from "@/lib/invoices/queries";
import type { InvoiceDTO } from "@/lib/invoices/types";
import { prisma } from "@/lib/prisma";
import { getStripeClient } from "@/lib/stripe/client";
import { toNumber } from "@/lib/visits/totals";

export type IssueRefundParams = {
  authorId: string;
  expectedAmount: number;
  paymentId?: string;
  amount: number;
  reason: string;
};

export type IssueRefundResult = {
  invoice: InvoiceDTO;
  receiptSent: boolean;
  refundAmount: number;
  stripeRefundId: string | null;
  paymentId: string;
};

export class RefundError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
    this.name = "RefundError";
  }
}

function paymentRefundableAmount(payment: Payment) {
  if (payment.refundedAt) return 0;
  return toNumber(payment.amount);
}

function computeAmountPaid(payments: Payment[]) {
  return payments.reduce((sum, payment) => sum + paymentRefundableAmount(payment), 0);
}

function resolveInvoiceStatus(params: {
  total: number;
  amountPaid: number;
  sentAt: Date | null;
  hadRefund: boolean;
}): InvoiceStatus {
  const { total, amountPaid, sentAt, hadRefund } = params;

  if (amountPaid <= 0 && total === 0 && hadRefund) return "REFUNDED";
  if (amountPaid <= 0) return sentAt ? "SENT" : "DRAFT";
  if (amountPaid >= total) return "PAID";
  return "PARTIAL";
}

function pickPayment(payments: Payment[], paymentId?: string) {
  if (paymentId) {
    return payments.find((payment) => payment.id === paymentId) ?? null;
  }

  return (
    payments.find((payment) => paymentRefundableAmount(payment) > 0 && payment.stripePaymentIntentId) ??
    payments.find((payment) => paymentRefundableAmount(payment) > 0) ??
    null
  );
}

export async function issueInvoiceRefund(
  companyId: string,
  invoiceId: string,
  params: IssueRefundParams
): Promise<IssueRefundResult> {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, companyId },
    include: { company: true, customer: true, payments: { orderBy: { paidAt: "desc" } } },
  });

  if (!invoice) {
    throw new RefundError("Invoice not found", 404);
  }

  if (invoice.status === "VOID") throw new RefundError("Reconcile this void invoice first.");
  const payment = pickPayment(invoice.payments, params.paymentId);
  if (!payment) {
    throw new RefundError("No refundable payment found", 404);
  }

  const refundable = paymentRefundableAmount(payment);
  if (refundable <= 0) {
    throw new RefundError("Payment has already been refunded", 400);
  }

  const refundAmount = params.amount;
  if (!params.reason?.trim() || params.reason.length > 500) throw new RefundError("Explain the discount in 1–500 characters.");
  if (params.expectedAmount !== refundable) throw new RefundError("Payment changed. Reload before refunding.", 409);
  if (refundAmount > Number(invoice.total)) throw new RefundError("Credit exceeds the invoice total.");
  if (!Number.isFinite(refundAmount) || Math.abs(refundAmount * 100 - Math.round(refundAmount * 100)) > 1e-6 || refundAmount < 0.01) {
    throw new RefundError("Refund amount must be greater than zero", 400);
  }

  if (refundAmount > refundable + 0.001) {
    throw new RefundError(`Refund amount cannot exceed ${refundable.toFixed(2)}`, 400);
  }

  let stripeRefundId: string | null = null;

  if (payment.method === "STRIPE" && payment.stripePaymentIntentId) {
    if (!process.env.STRIPE_SECRET_KEY) {
      throw new RefundError("Stripe is not configured", 503);
    }

    const stripe = getStripeClient();
    const refund = await stripe.refunds.create({
      payment_intent: payment.stripePaymentIntentId,
      amount: Math.round(refundAmount * 100),
      ...(params.reason?.trim() ? { reason: "requested_by_customer" as const } : {}),
      metadata: {
        invoiceId: invoice.id,
        paymentId: payment.id,
        companyId,
      },
    }, { idempotencyKey: ["refund", payment.id, refundable].join("-") });
    if (refund.status === "failed" || refund.status === "canceled") throw new RefundError("Stripe did not complete the refund.");
    stripeRefundId = refund.id;
  } else if (payment.method === "STRIPE" && !payment.stripePaymentIntentId) {
    throw new RefundError("This Stripe payment cannot be refunded automatically", 400);
  }

  const isFullRefund = refundAmount >= refundable - 0.001;
  const { remainingAmount, total } = refundTotals(Number(invoice.total), refundable, refundAmount);

  await prisma.$transaction(async tx => {
    const changed = await tx.payment.updateMany({
      where: { id: payment.id, amount: payment.amount, refundedAt: null },
      data: {
        amount: Math.round(remainingAmount * 100) / 100,
        refundedAt: isFullRefund ? new Date() : null,
        stripeRefundId: stripeRefundId ?? payment.stripeRefundId,
      },
    });
    if (!changed.count) throw new RefundError("Payment changed. Reconcile before retrying.", 409);
    const amountPaid = Math.round(computeAmountPaid(await tx.payment.findMany({ where: { invoiceId } })) * 100) / 100;
    const status = resolveInvoiceStatus({ total, amountPaid, sentAt: invoice.sentAt, hadRefund: true });
    const updated = await tx.invoice.updateMany({
      where: { id: invoiceId, companyId, total: invoice.total, status: invoice.status },
      data: {
        total, discountTotal: { increment: refundAmount },
        status, paidAt: status === "PAID" ? invoice.paidAt ?? new Date() : null,
      },
    });
    if (!updated.count) throw new RefundError("Invoice changed. Reconcile before retrying.", 409);
    if (invoice.visitId) {
      await tx.discount.create({ data: { visitId: invoice.visitId, type: "FIXED", amount: refundAmount,
        label: "Refund credit " + invoice.invoiceNumber } });
    }
    await tx.invoiceNote.create({ data: { invoiceId, authorId: params.authorId, automated: true,
      body: ["Refund $" + refundAmount.toFixed(2), "Discount", "Invoice total $" + total.toFixed(2),
        stripeRefundId, params.reason?.trim()].filter(Boolean).join(" · ") } });
    await tx.staffAuditLog.create({ data: { companyId, actorId: params.authorId, entityType: "Invoice",
      entityId: invoiceId, customerId: invoice.customerId, visitId: invoice.visitId, action: "REFUND",
      after: { refundAmount, total, reason: params.reason, stripeRefundId } } });
  });

  let receiptSent = false;
  if (invoice.customer.email?.trim()) {
    try {
      const result = await sendOperationalNotification({
        companyId, event: "INVOICE_PAID_RECEIPT",
        recipient: { customerId: invoice.customerId, name: invoice.customer.name, email: invoice.customer.email, phone: null },
        context: buildNotificationContext({ company: invoice.company, customer: invoice.customer }),
        options: { emailOnly: true, explicitChannelSend: true, invoiceId,
          customSubject: "Refund receipt for " + invoice.invoiceNumber,
          customMessage: [invoice.company.name, "Refund receipt · " + invoice.invoiceNumber,
            "Refund issued $" + refundAmount.toFixed(2) + " on " + new Date().toLocaleDateString("en-US", { timeZone: invoice.company.timezone || "America/Denver" }),
            "Discount applied $" + refundAmount.toFixed(2), "Revised invoice total $" + total.toFixed(2),
            stripeRefundId ? "Please allow time for your bank to post this refund to your original payment method." : "Contact us if you have questions about this refund."].join("\n") },
      });
      receiptSent = result.emailSent;
    } catch { console.error("Refund receipt delivery failed", invoiceId); }
  }

  const updatedInvoice = await getInvoiceForCompany(companyId, invoiceId);
  if (!updatedInvoice) {
    throw new RefundError("Invoice not found after refund", 404);
  }

  return {
    receiptSent,
    invoice: updatedInvoice,
    refundAmount,
    stripeRefundId,
    paymentId: payment.id,
  };
}
