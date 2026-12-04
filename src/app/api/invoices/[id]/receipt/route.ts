import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  badRequestResponse,
  forbiddenResponse,
  notFoundResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { writeStaffAuditLog } from "@/lib/audit/staff-audit";
import { canAccessInvoices } from "@/lib/invoices/permissions";
import { getInvoicePayUrl } from "@/lib/invoices/pay-url";
import { buildNotificationContext } from "@/lib/notifications/context";
import { sendOperationalNotification } from "@/lib/notifications/send";
import { loadReceiptInvoice, pdfEmailAttachment, renderReceiptPdf } from "@/lib/pdf/customer-documents";
import { ensureInvoicePublicToken } from "@/lib/security/public-capability";
import { toNumber } from "@/lib/visits/totals";

type Params = { params: Promise<{ id: string }> };

async function prepareReceipt(invoiceId: string, companyId: string) {
  const invoice = await loadReceiptInvoice(invoiceId, companyId);
  if (!invoice) return { error: notFoundResponse("Invoice not found") } as const;
  if (invoice.status !== "PAID") {
    return { error: badRequestResponse("Only fully paid invoices can be sent as paid receipts") } as const;
  }
  const recipient = invoice.customer.email?.trim();
  if (!recipient) {
    return { error: badRequestResponse("Add an email address to the customer before sending a receipt") } as const;
  }

  const pdf = await renderReceiptPdf(invoice, { workSummary: invoice.visit?.customerWorkSummary });
  const etag = `"${createHash("sha256")
    .update(JSON.stringify([invoice.companyId, invoice.id, invoice.customerId, recipient]))
    .update(pdf)
    .digest("hex")}"`;
  const filename = `Receipt-${invoice.invoiceNumber.replace(/[^\w]+/g, "-")}.pdf`;
  return { invoice, recipient, pdf, etag, filename } as const;
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser(request);
    if (!canAccessInvoices(user.role)) return forbiddenResponse();
    const { id } = await params;
    const receipt = await prepareReceipt(id, user.companyId);
    if ("error" in receipt) return receipt.error;

    return new NextResponse(new Uint8Array(receipt.pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${receipt.filename}"`,
        "Cache-Control": "private, no-store",
        "ETag": receipt.etag,
        "X-Receipt-Recipient": encodeURIComponent(receipt.recipient),
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    console.error("Invoice receipt preview failed", error);
    return NextResponse.json({ error: "Could not load the receipt preview" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser(request);
    if (!canAccessInvoices(user.role)) return forbiddenResponse();
    const previewEtag = request.headers.get("if-match");
    if (!previewEtag) return badRequestResponse("Open the receipt preview before sending");

    const { id } = await params;
    const receipt = await prepareReceipt(id, user.companyId);
    if ("error" in receipt) return receipt.error;
    if (previewEtag !== receipt.etag) {
      return NextResponse.json(
        { error: "The receipt or recipient changed. Open the updated preview before sending." },
        { status: 412 }
      );
    }

    const { invoice, recipient, filename, pdf } = receipt;
    const publicToken = await ensureInvoicePublicToken(invoice);
    const invoiceLink = getInvoicePayUrl(publicToken, invoice.company);
    const context = buildNotificationContext({
      company: invoice.company,
      customer: invoice.customer,
      invoice: { invoiceNumber: invoice.invoiceNumber, amount: toNumber(invoice.total), publicToken },
      visit: invoice.visit ?? undefined,
    });
    context.invoice_link = invoiceLink;
    context.payUrl = invoiceLink;

    const result = await sendOperationalNotification({
      companyId: user.companyId,
      event: "INVOICE_PAID_RECEIPT",
      recipient: {
        customerId: invoice.customerId,
        name: invoice.customer.name,
        email: recipient,
        phone: invoice.customer.phone,
      },
      context,
      options: {
        invoiceId: invoice.id,
        visitId: invoice.visitId ?? undefined,
        linkPlaceholders: { invoice: invoiceLink },
        emailAttachments: [pdfEmailAttachment(filename, pdf)],
        emailOnly: true,
        explicitChannelSend: true,
      },
    });
    if (!result.emailSent) {
      return NextResponse.json(
        { error: result.skipped[0] || "Could not email the receipt. Check your email delivery settings and try again." },
        { status: 503 }
      );
    }

    await writeStaffAuditLog({
      companyId: user.companyId,
      actorId: user.id,
      customerId: invoice.customerId,
      entityType: "Invoice",
      entityId: invoice.id,
      action: "SEND_RECEIPT",
      after: { recipient },
    });
    return NextResponse.json({ recipient });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    console.error("Invoice receipt email failed", error);
    return NextResponse.json({ error: "Could not email the receipt" }, { status: 500 });
  }
}
