import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/invoices/[id]/receipt/route";
import { signMobileAccessToken } from "@/lib/mobile-auth/tokens";
import { prisma } from "@/lib/prisma";

function stub(t: TestContext, target: object, method: string, replacement: unknown) {
  const original = Reflect.get(target, method);
  Object.assign(target, { [method]: replacement });
  t.after(() => { Object.assign(target, { [method]: original }); });
}

test("staff must preview the current itemized receipt and can email that same PDF", async (t) => {
  process.env.MOBILE_JWT_SECRET = "manual-receipt-test-only";
  process.env.TWILIO_EMAIL_API_KEY = "SK-test-only";
  process.env.TWILIO_EMAIL_API_SECRET = "email-test-only";
  process.env.OUTBOUND_COMMS_MODE = "normal";

  let role = "TECH";
  let frozen = false;
  const company = {
    name: "Example Lighting",
    sendgridFrom: "office@example.com",
    customerBaseUrl: "https://example.com",
    notifyInvoicePaid: false,
  };
  const invoice = {
    id: "invoice",
    invoiceNumber: "INV-123",
    companyId: "company-a",
    customerId: "customer",
    status: "PAID",
    total: 65,
    tax: 0,
    discountTotal: 0,
    paidAt: new Date("2026-11-01T12:00:00Z"),
    publicToken: "receipt-link",
    publicTokenExpiresAt: new Date("2099-01-01"),
    publicTokenRevokedAt: null,
    company,
    customer: { name: "Example Customer", email: "customer@example.com" },
    lineItems: [{ name: "Lighting installation", quantity: 1, total: 65 }],
    payments: [{ method: "CASH", paidAt: new Date("2026-11-01T12:00:00Z"), amount: 65 }],
  };
  stub(t, prisma.user, "findUnique", async () => ({
    id: "staff", companyId: "company-a", role, status: "ACTIVE",
  }));
  stub(t, prisma.invoice, "findFirst", async ({ where }: { where: object }) => {
    assert.deepEqual(where, { id: "invoice", companyId: "company-a" });
    return invoice;
  });
  stub(t, prisma.company, "findUnique", async () => ({ ...company, outboundCommsDisabled: frozen }));
  stub(t, prisma.customer, "findFirst", async () => invoice.customer);
  stub(t, prisma.blockedContact, "findFirst", async () => null);
  stub(t, prisma.notificationRule, "findMany", async () => []);
  stub(t, prisma.notificationDelivery, "create", async () => ({ id: "delivery" }));
  stub(t, prisma.notificationDelivery, "update", async () => ({}));
  stub(t, prisma.trackedLink, "create", async () => ({}));
  const audit = t.mock.fn(async (_input: object) => ({}));
  stub(t, prisma.staffAuditLog, "create", audit);

  const email = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://comms.twilio.com/v1/Emails");
    assert.equal(init.method, "POST");
    return new Response(null, { status: 202 });
  });

  const params = { params: Promise.resolve({ id: "invoice" }) };
  async function request(method: "GET" | "POST", etag?: string) {
    const token = await signMobileAccessToken({ sub: "staff", companyId: "company-a", role });
    return new NextRequest("https://crm.example.com/api/invoices/invoice/receipt", {
      method,
      headers: { authorization: `Bearer ${token}`, ...(etag ? { "If-Match": etag } : {}) },
    });
  }

  assert.equal((await GET(await request("GET"), params)).status, 403);
  role = "CSR";
  assert.equal((await POST(await request("POST"), params)).status, 400);
  invoice.status = "PARTIAL";
  assert.equal((await GET(await request("GET"), params)).status, 400);
  invoice.status = "PAID";

  const preview = await GET(await request("GET"), params);
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("content-type"), "application/pdf");
  assert.equal(preview.headers.get("cache-control"), "private, no-store");
  const etag = preview.headers.get("etag");
  assert.ok(etag);
  const pdf = Buffer.from(await preview.arrayBuffer());
  assert.match(pdf.toString(), /Lighting installation/);
  assert.match(pdf.toString(), /Payments/);

  invoice.customer.email = "updated@example.com";
  assert.equal((await POST(await request("POST", etag), params)).status, 412);
  invoice.customer.email = "customer@example.com";
  invoice.lineItems[0].name = "Updated lighting installation";
  assert.equal((await POST(await request("POST", etag), params)).status, 412);
  invoice.lineItems[0].name = "Lighting installation";
  frozen = true;
  assert.equal((await POST(await request("POST", etag), params)).status, 503);
  assert.equal(email.mock.callCount(), 0);
  frozen = false;

  assert.equal((await POST(await request("POST", etag), params)).status, 200);
  assert.equal(email.mock.callCount(), 1);
  const payload = JSON.parse(String(email.mock.calls[0].arguments[1].body));
  assert.deepEqual(payload.to, [{ address: invoice.customer.email }]);
  assert.deepEqual(payload.content.attachments, [{
    filename: "Receipt-INV-123.pdf",
    contentType: "application/pdf",
    content: pdf.toString("base64"),
  }]);
  assert.equal(audit.mock.callCount(), 1);
});
