import { pageWindow } from "@/lib/list-page";
import { InvoiceStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { activePublicCapability } from "@/lib/security/public-capability";
import { toNumber } from "@/lib/visits/totals";
import type { InvoiceDTO, PublicInvoiceDTO } from "./types";

export const invoiceInclude = {
  customer: { select: { id: true, name: true, phone: true, email: true, doNotService: true } },
  visit: { select: { id: true, title: true } },
  estimate: { select: { id: true, status: true } },
  lineItems: { orderBy: { sortOrder: "asc" as const } },
  payments: { orderBy: { paidAt: "desc" as const } },
  maintenanceBillingPeriods: {
    take: 1,
    orderBy: { dueDate: "desc" as const },
    select: {
      enrollment: {
        select: {
          id: true,
          template: { select: { name: true } },
        },
      },
    },
  },
} satisfies Prisma.InvoiceInclude;

type InvoicePayload = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

function computeAmountPaid(payments: InvoicePayload["payments"]) {
  return payments.reduce((sum, payment) => {
    if (payment.refundedAt) return sum;
    return sum + toNumber(payment.amount);
  }, 0);
}

export function serializeInvoice(invoice: InvoicePayload): InvoiceDTO {
  const amountPaid = computeAmountPaid(invoice.payments);
  const total = toNumber(invoice.total);
  const enrollment = invoice.maintenanceBillingPeriods[0]?.enrollment ?? null;

  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    status: invoice.status,
    subtotal: toNumber(invoice.subtotal),
    discountTotal: toNumber(invoice.discountTotal),
    tax: toNumber(invoice.tax),
    total,
    paidAt: invoice.paidAt?.toISOString() ?? null,
    sentAt: invoice.sentAt?.toISOString() ?? null,
    publicToken: invoice.publicToken,
    createdAt: invoice.createdAt.toISOString(),
    updatedAt: invoice.updatedAt.toISOString(),
    customer: invoice.customer,
    visit: invoice.visit,
    estimate: invoice.estimate,
    maintenancePlanEnrollment: enrollment
      ? { id: enrollment.id, planName: enrollment.template.name }
      : null,
    lineItems: invoice.lineItems.map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      quantity: toNumber(item.quantity),
      unitPrice: toNumber(item.unitPrice),
      total: toNumber(item.total),
      sortOrder: item.sortOrder,
    })),
    payments: invoice.payments.map((p) => ({
      id: p.id,
      amount: toNumber(p.amount),
      method: p.method,
      paidAt: p.paidAt.toISOString(),
      refundedAt: p.refundedAt?.toISOString() ?? null,
    })),
    amountPaid,
    balanceDue: ["VOID", "REFUNDED", "PAID"].includes(invoice.status) ? 0 : Math.max(0, Math.round((total - amountPaid) * 100) / 100),
  };
}

export function serializePublicInvoice(
  invoice: InvoicePayload & { company: { name: string } }
): PublicInvoiceDTO {
  const serialized = serializeInvoice(invoice);
  return {
    companyName: invoice.company.name,
    customerName: invoice.customer.name,
    invoiceNumber: serialized.invoiceNumber,
    status: serialized.status,
    subtotal: serialized.subtotal,
    discountTotal: serialized.discountTotal,
    tax: serialized.tax,
    total: serialized.total,
    paidAt: serialized.paidAt,
    createdAt: serialized.createdAt,
    lineItems: serialized.lineItems,
    amountPaid: serialized.amountPaid,
    balanceDue: serialized.balanceDue,
  };
}

export async function listInvoices(
  companyId: string,
  filters?: { page?: number; customerId?: string; status?: string; search?: string }
) {
  const where: Prisma.InvoiceWhereInput = { companyId };

  if (filters?.customerId) where.customerId = filters.customerId;
  if (filters?.status === "open") where.status = {in:["SENT","PARTIAL"]};
  else if (filters?.status) where.status = filters.status as Prisma.EnumInvoiceStatusFilter["equals"];

  if (filters?.search?.trim()) {
    const q = filters.search.trim();
    where.OR = [
      { invoiceNumber: { contains: q, mode: "insensitive" } },
      { customer: { name: { contains: q, mode: "insensitive" } } },
    ];
  }

  if (filters?.page) return invoicePage(companyId, where, filters.page, filters);
  const invoices = await prisma.invoice.findMany({
    where,
    include: invoiceInclude,
    orderBy: { createdAt: "desc" },
    take: 500,
  });

  const rows = invoices.map(serializeInvoice);
  const results = filters?.status === "open" ? rows.filter(row => row.balanceDue > 0) : rows;
  return { rows: results, total: results.length };
}

/** Open invoice AR: remaining balance on every non-paid, non-void invoice (including drafts). */
export async function getOutstandingReceivables(
  companyId: string,
  filters?: { customerId?: string }
) {
  const invoices = await prisma.invoice.findMany({
    where: {
      companyId,
      status: { notIn: [InvoiceStatus.PAID, InvoiceStatus.REFUNDED, InvoiceStatus.VOID] },
      ...(filters?.customerId ? { customerId: filters.customerId } : {}),
    },
    select: {
      id: true,
      invoiceNumber: true,
      status: true,
      total: true,
      createdAt: true,
      customer: { select: { id: true, name: true } },
      payments: { select: { amount: true, refundedAt: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  const rows = invoices
    .map((invoice) => {
      const total = toNumber(invoice.total);
      const amountPaid = invoice.payments.reduce((sum, payment) => {
        if (payment.refundedAt) return sum;
        return sum + toNumber(payment.amount);
      }, 0);
      const balanceDue = Math.max(0, Math.round((total - amountPaid) * 100) / 100);
      return {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        status: invoice.status,
        customer: invoice.customer,
        total,
        amountPaid: Math.round(amountPaid * 100) / 100,
        balanceDue,
        createdAt: invoice.createdAt.toISOString(),
      };
    })
    .filter((row) => row.balanceDue > 0);

  const totalOutstanding =
    Math.round(rows.reduce((sum, row) => sum + row.balanceDue, 0) * 100) / 100;
  const largest = [...rows].sort((a, b) => b.balanceDue - a.balanceDue).slice(0, 25);

  return {
    totalOutstanding,
    invoiceCount: rows.length,
    invoices: largest,
  };
}

export async function getInvoiceForCompany(companyId: string, invoiceId: string) {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, companyId },
    include: invoiceInclude,
  });
  return invoice ? serializeInvoice(invoice) : null;
}

export async function getPublicInvoiceByToken(token: string) {
  const invoice = await prisma.invoice.findFirst({
    where: activePublicCapability(token),
    include: { ...invoiceInclude, company: { select: { name: true } } },
  });
  return invoice ? serializePublicInvoice(invoice) : null;
}

async function invoicePage(companyId: string, where: Prisma.InvoiceWhereInput, page: number,
  filters: { search?: string; status?: string; customerId?: string }) {
  const search = filters.search?.trim();
  const open = filters.status === "open";
  let total: number;
  if (open) {
    const query = Prisma.sql`
      FROM "Invoice" i JOIN "Customer" c ON i."customerId" = c.id
      WHERE i."companyId" = ${companyId} AND c."companyId" = ${companyId}
        AND i.status IN ('SENT', 'PARTIAL')
        AND i.total > COALESCE((SELECT SUM(p.amount) FROM "Payment" p
          WHERE p."invoiceId" = i.id AND p."refundedAt" IS NULL), 0)
        ${filters.customerId ? Prisma.sql`AND i."customerId" = ${filters.customerId}` : Prisma.empty}
        ${search ? Prisma.sql`AND (i."invoiceNumber" ILIKE ${"%" + search + "%"} OR c.name ILIKE ${"%" + search + "%"})` : Prisma.empty}`;
    const { take, skip } = pageWindow(page);
    const [count] = await prisma.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total ${query}`;
    const ids = await prisma.$queryRaw<{ id: string }[]>`
      SELECT i.id ${query} ORDER BY i."createdAt" DESC, i.id DESC LIMIT ${take} OFFSET ${skip}`;
    where.id = { in: ids.map(row => row.id) };
    total = Number(count.total);
  } else {
    total = await prisma.invoice.count({ where });
  }
  const items = await prisma.invoice.findMany({
    where, ...(open ? {} : pageWindow(page)),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true, invoiceNumber: true, status: true, total: true, publicToken: true, createdAt: true,
      visit: invoiceInclude.visit, customer: invoiceInclude.customer,
      maintenanceBillingPeriods: invoiceInclude.maintenanceBillingPeriods,
      payments: { where: { refundedAt: null }, select: { amount: true } },
    },
  });
  const rows = items.map(({ payments, maintenanceBillingPeriods, ...invoice }) => {
    const enrollment = maintenanceBillingPeriods[0]?.enrollment;
    const amountPaid = payments.reduce((sum,p) => sum.plus(p.amount), new Prisma.Decimal(0));
    const balanceDue = ["VOID", "REFUNDED", "PAID"].includes(invoice.status)
      ? 0 : Math.max(0, invoice.total.minus(amountPaid).toNumber());
    return { ...invoice, total: invoice.total.toNumber(), balanceDue, amountPaid: amountPaid.toNumber(),
      maintenancePlanEnrollment: enrollment ? { id: enrollment.id, planName: enrollment.template.name } : null };
  });
  return { rows: open ? rows.filter(row => row.balanceDue > 0) : rows, total };
}
