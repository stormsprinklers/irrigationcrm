import { InvoiceStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getInvoiceForCompany } from "@/lib/invoices/queries";

export async function voidInvoice(companyId: string, invoiceId: string) {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, companyId },
  });
  if (!invoice) return { error: "Not found", status: 404 as const };
  if (invoice.status === InvoiceStatus.VOID) {
    return { error: "Invoice is already void", status: 400 as const };
  }
  if (invoice.status === InvoiceStatus.REFUNDED) {
    return { error: "Refunded invoices cannot be voided", status: 400 as const };
  }

  const result = await prisma.invoice.updateMany({
    where: { id: invoice.id, status: invoice.status, payments: { none: { refundedAt: null, amount: { gt: 0 } } } },
    data: { status: InvoiceStatus.VOID },
  });

  if (!result.count) return { error: "Review retained payments or recent changes before voiding this invoice.", status: 409 as const };
  const updated = await getInvoiceForCompany(companyId, invoice.id);
  return { invoice: updated };
}

export async function deleteInvoice(
  companyId: string,
  invoiceId: string,
  options: { voidFirst?: boolean } = {}
) {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, companyId },
    include: { payments: true },
  });
  if (!invoice) return { error: "Not found", status: 404 as const };

  if (options.voidFirst && invoice.status !== InvoiceStatus.VOID) {
    const voided = await voidInvoice(companyId, invoiceId);
    if ("error" in voided) {
      return voided;
    }
  }

  await prisma.invoice.delete({ where: { id: invoice.id } });
  return { ok: true as const, invoiceNumber: invoice.invoiceNumber };
}
