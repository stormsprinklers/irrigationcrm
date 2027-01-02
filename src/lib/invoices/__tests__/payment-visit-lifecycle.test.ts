import assert from "node:assert/strict";
import test from "node:test";
import { isolatedModule } from "@/lib/__tests__/review-sandbox";
import * as totals from "@/lib/visits/totals";

test("payment and duplicate callback leave work in progress and notify once", async () => {
  const visit = { id: "visit", status: "IN_PROGRESS" };
  const events: string[] = [];
  const payments: { invoiceId: string; stripePaymentIntentId: string; amount: number }[] = [];
  const invoice = { id: "invoice", total: 22.05, status: "SENT", payments, customer: { name: "Test" },
    company: { notifyInvoicePaid: true }, visitId: visit.id, companyId: "test", customerId: "customer" };
  const effect = (name: string) => async () => { events.push(name); };
  const prisma = {
    invoice: { findUnique: async () => invoice, update: ({ data }: { data: object }) => Object.assign(invoice, data) },
    payment: {
      findFirst: async ({ where }: { where: { stripePaymentIntentId: string } }) =>
        payments.find(p => p.stripePaymentIntentId === where.stripePaymentIntentId),
      create: ({ data }: { data: typeof payments[number] }) => payments.push(data),
    },
    visit: { findFirst: async () => visit, update: effect("visit updated"), updateMany: effect("visit updated") },
    visitEvent: { create: effect("visit event") },
    maintenancePlanBillingPeriod: { updateMany: effect("period") },
    $transaction: async (operations: unknown[]) => Promise.all(operations),
  };
  const { recordInvoicePayment } = isolatedModule<typeof import("../record-payment")>(
    "src/lib/invoices/record-payment.ts", {
      "@/lib/security/operation-failure": { operationFailure: () => assert.fail("unexpected failure") },
      "@/lib/prisma": { prisma }, "@/lib/visits/totals": totals,
      "@/lib/customers/pipeline": { advanceCustomerPipeline: effect("pipeline") },
      "@/lib/notifications/invoice-notify": { notifyInvoiceViaTemplates: effect("receipt") },
      "@/lib/notifications/payment-events": { notifyAdminsOfPaymentOutcome: effect("admin") },
      "@/lib/notifications/visit-events": { onInvoiceFullyPaid: effect("paid") },
      "@/lib/referrals/conversion": { onReferralInvoicePaid: effect("referral") },
    });
  const payment = { invoiceId: invoice.id, amount: 22.05, stripePaymentIntentId: "test-intent" };
  assert.equal((await recordInvoicePayment(payment))?.recorded, true);
  assert.equal((await recordInvoicePayment(payment))?.alreadyRecorded, true);
  assert.equal(payments.length, 1);
  assert.equal(invoice.status, "PAID");
  assert.equal(visit.status, "IN_PROGRESS");
  assert.deepEqual(events, ["pipeline", "admin", "receipt", "paid", "period", "referral"]);
});
