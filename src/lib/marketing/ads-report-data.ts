import type { AdsDateRange } from "@/lib/marketing/ads-date-range";
import {
  getGoogleAdsDetailedExport,
  type AdsExportMetricRow,
  type AdsMonthlyRow,
} from "@/lib/marketing/ads-platform-export";
import { getGoogleLsaSummary } from "@/lib/google-ads/client";
import { getAttributionKpis } from "@/lib/marketing/attribution-kpis";
import type {
  MarketingReportDocument,
  MarketingReportSection,
  MarketingReportTable,
} from "@/lib/marketing/report-pdf";
import { getMetaAdsDetailedExport } from "@/lib/meta/ads";
import { prisma } from "@/lib/prisma";

const number = (value: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
const money = (value: number | null | undefined) => value == null
  ? "Unavailable"
  : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
const percent = (value: number | null | undefined) => value == null ? "Unavailable" : `${(value * 100).toFixed(1)}%`;
const ratio = (numerator: number, denominator: number) => denominator > 0 ? numerator / denominator : null;

function result<T>(value: PromiseSettledResult<T>) {
  return value.status === "fulfilled" ? value.value : null;
}

function error(value: PromiseSettledResult<unknown>, label: string) {
  return value.status === "rejected"
    ? `${label}: ${value.reason instanceof Error ? value.reason.message : "data unavailable"}`
    : null;
}

function volumeTable(title: string, rows: AdsExportMetricRow[]): MarketingReportTable {
  return {
    title: `${title} - volume and cost`,
    columns: [
      { label: "Platform", width: 1 },
      { label: "Campaign", width: 1.8 },
      { label: "Status", width: 0.8 },
      { label: "Item", width: 2.4 },
      { label: "Impr.", align: "right" },
      { label: "Clicks", align: "right" },
      { label: "Cost", align: "right" },
      { label: "Avg CPC", align: "right" },
    ],
    rows: rows.map((row) => [
      row.platform,
      row.campaign,
      row.status,
      row.secondary ? `${row.label} (${row.secondary})` : row.label,
      number(row.impressions),
      number(row.clicks),
      money(row.cost),
      money(ratio(row.cost, row.clicks)),
    ]),
    emptyMessage: `No ${title.toLowerCase()} data was available for this period.`,
  };
}

function completeCsvTable(title: string, rows: AdsExportMetricRow[]): MarketingReportTable {
  return {
    title: `${title} - complete CSV data`,
    csvOnly: true,
    columns: [
      { label: "Platform" }, { label: "Campaign ID" }, { label: "Campaign" },
      { label: "Campaign status" }, { label: "Ad group" }, { label: "Item" },
      { label: "Details" }, { label: "Impressions" }, { label: "Clicks" },
      { label: "Cost" }, { label: "Average CPC" }, { label: "Conversions" },
      { label: "Conversion value" }, { label: "Cost per conversion" },
      { label: "Conversion rate" }, { label: "Search impression share" },
    ],
    rows: rows.map((row) => [
      row.platform, row.campaignId, row.campaign, row.status, row.adGroup ?? "",
      row.label, row.secondary ?? "", String(row.impressions), String(row.clicks),
      row.cost.toFixed(2), ratio(row.cost, row.clicks)?.toFixed(2) ?? "",
      String(row.conversions), row.conversionValue.toFixed(2),
      ratio(row.cost, row.conversions)?.toFixed(2) ?? "",
      ratio(row.conversions, row.clicks)?.toFixed(6) ?? "",
      row.searchImpressionShare?.toFixed(6) ?? "",
    ]),
  };
}

function conversionTable(title: string, rows: AdsExportMetricRow[]): MarketingReportTable {
  return {
    title: `${title} - conversions and efficiency`,
    columns: [
      { label: "Platform", width: 1 },
      { label: "Campaign", width: 1.7 },
      { label: "Item", width: 2.4 },
      { label: "Conversions", align: "right" },
      { label: "Conv. value", align: "right" },
      { label: "Cost / conv.", align: "right" },
      { label: "Conv. rate", align: "right" },
      { label: "Search IS", align: "right" },
    ],
    rows: rows.map((row) => [
      row.platform,
      row.campaign,
      row.label,
      number(row.conversions),
      money(row.conversionValue),
      money(ratio(row.cost, row.conversions)),
      percent(ratio(row.conversions, row.clicks)),
      percent(row.searchImpressionShare),
    ]),
    emptyMessage: `No ${title.toLowerCase()} conversion data was available for this period.`,
  };
}

function detailedSection(
  title: string,
  description: string,
  rows: AdsExportMetricRow[],
  notes: string[] = []
): MarketingReportSection {
  return {
    title,
    description,
    tables: [volumeTable(title, rows), conversionTable(title, rows), completeCsvTable(title, rows)],
    notes,
    pageBreakBefore: true,
  };
}

function aggregateMonthly(rows: AdsMonthlyRow[]) {
  const map = new Map<string, AdsMonthlyRow>();
  for (const row of rows) {
    const key = `${row.month}|${row.platform}|${row.secondary ?? ""}`;
    const current = map.get(key) ?? {
      ...row,
      campaignId: "",
      campaign: "All campaigns",
      label: row.secondary || "All services",
      status: "ALL",
      impressions: 0,
      clicks: 0,
      cost: 0,
      conversions: 0,
      conversionValue: 0,
      searchImpressionShare: null,
    };
    current.impressions += row.impressions;
    current.clicks += row.clicks;
    current.cost += row.cost;
    current.conversions += row.conversions;
    current.conversionValue += row.conversionValue;
    map.set(key, current);
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month) || a.platform.localeCompare(b.platform));
}

function executiveFindings(input: {
  searchTerms: AdsExportMetricRow[];
  geographic: AdsExportMetricRow[];
  landingPages: AdsExportMetricRow[];
  monthly: AdsMonthlyRow[];
}) {
  const findings: string[][] = [];
  const highestDemand = [...input.searchTerms].sort((a, b) => b.impressions - a.impressions)[0];
  const highestConverting = [...input.searchTerms].sort((a, b) => b.conversions - a.conversions)[0];
  const bestGeo = [...input.geographic].sort((a, b) =>
    (b.conversionValue || b.conversions) - (a.conversionValue || a.conversions)
  )[0];
  const underserved = [...input.geographic]
    .filter((row) => row.impressions > 0)
    .sort((a, b) => b.impressions - a.impressions)
    .find((row) => row.conversions === 0);
  const bestLanding = [...input.landingPages].sort((a, b) => b.conversions - a.conversions)[0];
  const waste = [...input.searchTerms]
    .filter((row) => row.cost > 0 && row.conversions === 0)
    .sort((a, b) => b.cost - a.cost)[0];
  const monthTotals = new Map<string, number>();
  for (const row of input.monthly) monthTotals.set(row.month, (monthTotals.get(row.month) ?? 0) + row.conversions);
  const bestMonth = [...monthTotals].sort((a, b) => b[1] - a[1])[0];

  if (highestDemand) findings.push(["Keyword opportunity", "Highest demand", highestDemand.label, `${number(highestDemand.impressions)} impressions`]);
  if (highestConverting) findings.push(["Keyword opportunity", "Highest converting", highestConverting.label, `${number(highestConverting.conversions)} conversions at ${money(ratio(highestConverting.cost, highestConverting.conversions))} each`]);
  if (bestGeo) findings.push(["Geographic opportunity", "Best current market", bestGeo.label, `${number(bestGeo.conversions)} conversions; ${money(bestGeo.conversionValue)} conversion value`]);
  if (underserved) findings.push(["Geographic opportunity", "Review underserved market", underserved.label, `${number(underserved.impressions)} impressions and no recorded conversions`]);
  if (bestMonth) findings.push(["Seasonality", "Highest conversion month", bestMonth[0], `${number(bestMonth[1])} conversions`]);
  if (bestLanding) findings.push(["SEO priority", "Best paid landing page", bestLanding.label, `${number(bestLanding.conversions)} paid conversions`]);
  if (highestDemand) findings.push(["SEO priority", "Organic content target", highestDemand.label, "High paid-search demand; assess an organic page or content cluster"]);
  if (waste) findings.push(["Wasted spending", "Review search relevance", waste.label, `${money(waste.cost)} spent with no recorded conversions`]);
  return findings;
}

export async function loadAdsReportDocument(
  companyId: string,
  range: AdsDateRange
): Promise<MarketingReportDocument> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      name: true,
      address: true,
      city: true,
      state: true,
      zip: true,
      phone: true,
      website: true,
      brandPrimaryColor: true,
    },
  });
  if (!company) throw new Error("Company not found");

  const settled = await Promise.allSettled([
    getGoogleAdsDetailedExport(companyId, range),
    getMetaAdsDetailedExport(companyId, range),
    getGoogleLsaSummary(companyId, range),
    getAttributionKpis(companyId, range),
  ] as const);
  const google = result(settled[0]);
  const meta = result(settled[1]);
  const lsa = result(settled[2]);
  const attribution = result(settled[3]);
  const campaigns = [...(google?.campaigns ?? []), ...(meta?.campaigns ?? [])];
  const monthly = [...(google?.monthlyCampaigns ?? []), ...(meta?.monthlyCampaigns ?? [])];
  const monthlyAggregated = aggregateMonthly(monthly);
  const spend = campaigns.reduce((sum, row) => sum + row.cost, 0);
  const impressions = campaigns.reduce((sum, row) => sum + row.impressions, 0);
  const clicks = campaigns.reduce((sum, row) => sum + row.clicks, 0);
  const conversions = campaigns.reduce((sum, row) => sum + row.conversions, 0);
  const conversionValue = campaigns.reduce((sum, row) => sum + row.conversionValue, 0);
  const searchTerms = google?.searchTerms ?? [];
  const geographic = google?.geographic ?? [];
  const landingPages = google?.landingPages ?? [];
  const sourceNotes = [
    error(settled[0], "Google Ads"),
    error(settled[1], "Meta Ads"),
    error(settled[2], "Google Local Services Ads"),
    error(settled[3], "CRM attribution"),
    ...(google?.errors ?? []),
    ...(range.isAllTime ? ["Meta Ads all-time insights are limited by Meta to the latest available 37 months."] : []),
  ].filter((value): value is string => Boolean(value));

  const findings = executiveFindings({ searchTerms, geographic, landingPages, monthly });
  const sections: MarketingReportSection[] = [
    {
      title: "Executive summary",
      description: "Cross-platform paid advertising performance with CRM attribution where available.",
      metrics: [
        { label: "Total spend", value: money(attribution?.totalAdSpend || spend) },
        { label: "Impressions", value: number(impressions) },
        { label: "Clicks", value: number(clicks) },
        { label: "Average CPC", value: money(ratio(spend, clicks)) },
        { label: "Platform conversions", value: number(attribution?.paidPlatformConversions ?? conversions) },
        { label: "Conversion rate", value: percent(ratio(conversions, clicks)) },
        { label: "Cost per conversion", value: money(attribution?.paidCostPerLead ?? ratio(spend, conversions)) },
        { label: "Conversion value", value: money(conversionValue) },
        { label: "Paid attributed revenue", value: money(attribution?.paidAttributedRevenue) },
        { label: "Attributed ROAS", value: attribution?.averageRoas == null ? "Unavailable" : `${attribution.averageRoas.toFixed(2)}x` },
        { label: "Paid CRM leads", value: number(attribution?.paidCrmLeadsInRange ?? 0) },
        { label: "LSA charged leads", value: number(lsa?.chargedLeads ?? 0) },
      ],
      tables: [{
        title: "Executive findings and priorities",
        columns: [
          { label: "Area", width: 1.4 },
          { label: "Finding", width: 1.6 },
          { label: "Opportunity / issue", width: 2.7 },
          { label: "Evidence / action", width: 3.3 },
        ],
        rows: findings,
        emptyMessage: "Not enough detailed advertising data was available to generate findings.",
      }],
      notes: sourceNotes,
    },
    detailedSection(
      "Search terms",
      "What customers actually searched for in Google Ads, including spend and conversion efficiency.",
      searchTerms
    ),
    detailedSection(
      "Keywords",
      "Google Ads keyword performance, match type/status, conversions, and search impression share.",
      google?.keywords ?? []
    ),
    detailedSection(
      "Campaigns and platforms",
      "Google and Meta campaign performance. Paused and historical campaigns are included when returned by the platform.",
      campaigns,
      lsa ? [`Google LSA: ${number(lsa.leads)} leads, ${number(lsa.chargedLeads)} charged, ${number(lsa.bookedLeads)} booked.`] : []
    ),
    detailedSection(
      "Geographic / matched locations",
      "Google Ads demand and performance by matched user location.",
      geographic
    ),
    detailedSection(
      "Landing pages",
      "Google Ads landing-page traffic, cost, and recorded conversions.",
      landingPages
    ),
    {
      title: "Monthly campaign performance",
      description: "Month-by-month seasonality across Google and Meta, with service/channel detail where available.",
      tables: [
        {
          title: "Monthly totals by platform and service type",
          columns: [
            { label: "Month", width: 1.2 },
            { label: "Platform", width: 1.2 },
            { label: "Service / channel", width: 1.8 },
            { label: "Impr.", align: "right" },
            { label: "Clicks", align: "right" },
            { label: "Cost", align: "right" },
            { label: "Conversions", align: "right" },
            { label: "Conv. value", align: "right" },
          ],
          rows: monthlyAggregated.map((row) => [
            row.month,
            row.platform,
            row.label,
            number(row.impressions),
            number(row.clicks),
            money(row.cost),
            number(row.conversions),
            money(row.conversionValue),
          ]),
          emptyMessage: "No monthly campaign history was available.",
        },
        {
          title: "Monthly campaign detail",
          columns: [
            { label: "Month", width: 1.1 },
            { label: "Platform", width: 1 },
            { label: "Campaign", width: 2.4 },
            { label: "Status", width: 0.9 },
            { label: "Cost", align: "right" },
            { label: "Clicks", align: "right" },
            { label: "Conversions", align: "right" },
            { label: "Cost / conv.", align: "right" },
          ],
          rows: monthly.map((row) => [
            row.month,
            row.platform,
            row.campaign,
            row.status,
            money(row.cost),
            number(row.clicks),
            number(row.conversions),
            money(ratio(row.cost, row.conversions)),
          ]),
          emptyMessage: "No monthly campaign detail was available.",
        },
        {
          title: "Monthly campaign detail - complete CSV data",
          csvOnly: true,
          columns: [
            { label: "Month" }, { label: "Platform" }, { label: "Campaign ID" },
            { label: "Campaign" }, { label: "Status" }, { label: "Service / channel" },
            { label: "Impressions" }, { label: "Clicks" }, { label: "Cost" },
            { label: "Average CPC" }, { label: "Conversions" }, { label: "Conversion value" },
            { label: "Cost per conversion" }, { label: "Conversion rate" },
            { label: "Search impression share" },
          ],
          rows: monthly.map((row) => [
            row.month, row.platform, row.campaignId, row.campaign, row.status, row.secondary ?? "",
            String(row.impressions), String(row.clicks), row.cost.toFixed(2),
            ratio(row.cost, row.clicks)?.toFixed(2) ?? "", String(row.conversions),
            row.conversionValue.toFixed(2), ratio(row.cost, row.conversions)?.toFixed(2) ?? "",
            ratio(row.conversions, row.clicks)?.toFixed(6) ?? "",
            row.searchImpressionShare?.toFixed(6) ?? "",
          ]),
        },
      ],
      pageBreakBefore: true,
    },
  ];

  return {
    title: "Paid Advertising Executive Report",
    company,
    periodLabel: range.label,
    generatedAt: new Date(),
    sections,
  };
}

