import {
  EstimateStatus,
  InvoiceStatus,
  VisitStatus,
  type DiscountType,
} from "@prisma/client";
import { endOfDay, startOfDay, startOfMonth, startOfYear, subDays } from "date-fns";
import { prisma } from "@/lib/prisma";
import { reconcileNeedsSchedulingEstimates } from "@/lib/estimates/scheduling";
import { getPaidInvoiceRevenue } from "@/lib/reporting/paid-invoice-revenue";
import { sumDiscounts, sumLineItems, toNumber } from "@/lib/visits/totals";
import type { HomeDateRange, HomeKpi, HomeSummaryCard, HomeSummaryDTO } from "./types";

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

function getRangeBounds(range: HomeDateRange) {
  const now = new Date();
  const end = endOfDay(now);
  if (range === "mtd") return { start: startOfMonth(now), end };
  if (range === "last30") return { start: startOfDay(subDays(now, 30)), end };
  return { start: startOfYear(now), end };
}

async function visitTotal(visit: {
  lineItems: { quantity: unknown; unitPrice: unknown; total: unknown }[];
  discounts: { type: DiscountType; amount: unknown }[];
}) {
  const subtotal = sumLineItems(visit.lineItems);
  const discountTotal = sumDiscounts(subtotal, visit.discounts);
  return Math.max(0, subtotal - discountTotal);
}

export async function getHomeSummary(
  companyId: string,
  dateRange: HomeDateRange = "ytd"
): Promise<Omit<HomeSummaryDTO, "greeting">> {
  const { start, end } = getRangeBounds(dateRange);
  await reconcileNeedsSchedulingEstimates(companyId);

  const [openEstimates, unscheduledVisits, needsSchedulingEstimates, openInvoices, completedVisits, newCustomers, paidInvoiceRevenue] =
    await Promise.all([
      prisma.estimate.findMany({
        where: { companyId, status: { in: [EstimateStatus.DRAFT, EstimateStatus.SENT] } },
        select: { total: true },
      }),
      prisma.visit.findMany({
        where: { companyId, status: VisitStatus.UNSCHEDULED },
        include: { lineItems: true, discounts: true },
      }),
      prisma.estimate.findMany({
        where: { companyId, needsScheduling: true },
        select: { id: true, total: true },
      }),
      prisma.invoice.findMany({
        where: { companyId, status: { in: [InvoiceStatus.SENT, InvoiceStatus.PARTIAL] } },
        include: { payments: true },
      }),
      prisma.visit.findMany({
        where: {
          companyId,
          status: VisitStatus.COMPLETED,
          updatedAt: { gte: start, lte: end },
        },
        include: { lineItems: true, discounts: true },
      }),
      prisma.customer.count({
        where: { companyId, createdAt: { gte: start, lte: end } },
      }),
      getPaidInvoiceRevenue(companyId, start, end),
    ]);

  const estimatesTotal = openEstimates.reduce((s, e) => s + toNumber(e.total), 0);
  const unscheduledTotal = (
    await Promise.all(unscheduledVisits.map((v) => visitTotal(v)))
  ).reduce((s, t) => s + t, 0);
  const openInvoiceBalance = openInvoices.reduce((s, inv) => {
    const paid = inv.payments
      .filter((p) => !p.refundedAt)
      .reduce((sum, p) => sum + toNumber(p.amount), 0);
    return s + Math.max(0, toNumber(inv.total) - paid);
  }, 0);

  let jobRevenueFixed = 0;
  for (const v of completedVisits) {
    jobRevenueFixed += await visitTotal(v);
  }

  const jobsCompleted = completedVisits.length;
  const avgJobSize = jobsCompleted > 0 ? jobRevenueFixed / jobsCompleted : 0;

  const bookedVisits = await prisma.visit.count({
    where: { companyId, createdAt: { gte: start, lte: end } },
  });

  const cards: HomeSummaryCard[] = [
    {
      title: "Estimates",
      highlight: {
        label: `${openEstimates.length} Open estimate${openEstimates.length === 1 ? "" : "s"}`,
        value: formatCurrency(estimatesTotal),
      },
      linkLabel: "View all estimates",
      href: "/customers/estimates",
    },
    {
      title: "Visits",
      highlight: {
        label: `${unscheduledVisits.length} Unscheduled · ${needsSchedulingEstimates.length} need scheduling`,
        value: formatCurrency(unscheduledTotal),
      },
      linkLabel: "View all visits",
      href: "/customers/jobs",
    },
    {
      title: "Invoices",
      highlight: {
        label: `${openInvoices.length} Open invoice${openInvoices.length === 1 ? "" : "s"}`,
        value: formatCurrency(openInvoiceBalance),
      },
      linkLabel: "View open invoices",
      href: "/customers/invoices?status=open",
    },
  ];

  const kpis: HomeKpi[] = [
    { label: "Paid invoice revenue", value: formatCurrency(paidInvoiceRevenue), change: "—" },
    { label: "Visits Completed", value: String(jobsCompleted), change: "—" },
    { label: "Average Visit Size", value: formatCurrency(avgJobSize), change: "—" },
    { label: "Total New Visits Booked", value: String(bookedVisits), change: "—" },
    { label: "New Customers", value: String(newCustomers), change: "—" },
  ];

  return { cards, kpis, dateRange };
}
