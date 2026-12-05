import type { AdsDateRange } from "@/lib/marketing/ads-date-range";
import { metaInsightsField } from "@/lib/marketing/ads-date-range";
import { prisma } from "@/lib/prisma";
import type { AdsExportMetricRow, AdsMonthlyRow } from "@/lib/marketing/ads-platform-export";

const GRAPH_VERSION = "v21.0";
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

export type MetaAdsConnectionStatus = {
  connected: boolean;
  hasToken: boolean;
  adAccountId: string | null;
  adAccountName: string | null;
  connectedAt: string | null;
  setupUrl: "/settings/integrations/meta-ads";
  usesMetaWebhooksToken: boolean;
};

export type MetaAdAccount = {
  id: string;
  accountId: string;
  name: string;
  currency: string | null;
  status: string | null;
};

export type MetaAdsCampaignRow = {
  id: string;
  name: string;
  status: string;
  objective: string | null;
  dailyBudget: number | null;
  lifetimeBudget: number | null;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
};

export type MetaAdsSummary = {
  adAccountId: string;
  adAccountName: string;
  days: number;
  startDate: string;
  endDate: string;
  rangeLabel: string;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  activeCampaigns: number;
  campaigns: MetaAdsCampaignRow[];
};

export class MetaAdsApiError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

async function graphGet<T>(path: string, accessToken: string, params: Record<string, string> = {}) {
  const url = new URL(path.startsWith("http") ? path : `${GRAPH_BASE}${path}`);
  url.searchParams.set("access_token", accessToken);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));

  const res = await fetch(url.toString(), { cache: "no-store" });
  const data = (await res.json()) as T & { error?: { message?: string; code?: number } };

  if (!res.ok || data.error) {
    throw new MetaAdsApiError(data.error?.message ?? `Meta Graph API error (${res.status})`, res.status);
  }

  return data;
}

export async function getMetaAdsAccessToken(companyId: string) {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { metaAdsAccessToken: true, metaPageAccessToken: true },
  });

  const token = company?.metaAdsAccessToken ?? company?.metaPageAccessToken;
  if (!token) {
    throw new MetaAdsApiError(
      "Add a Meta access token with ads_read in Settings → Meta Ads (or Meta webhooks)",
      400
    );
  }

  return { token, dedicated: Boolean(company?.metaAdsAccessToken) };
}

export async function getMetaAdsConnectionStatus(companyId: string): Promise<MetaAdsConnectionStatus> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      metaAdsAccessToken: true,
      metaPageAccessToken: true,
      metaAdAccountId: true,
      metaAdAccountName: true,
      metaAdsConnectedAt: true,
    },
  });

  const hasToken = Boolean(company?.metaAdsAccessToken || company?.metaPageAccessToken);

  return {
    connected: Boolean(hasToken && company?.metaAdAccountId),
    hasToken,
    adAccountId: company?.metaAdAccountId ?? null,
    adAccountName: company?.metaAdAccountName ?? null,
    connectedAt: company?.metaAdsConnectedAt?.toISOString() ?? null,
    setupUrl: "/settings/integrations/meta-ads",
    usesMetaWebhooksToken: Boolean(!company?.metaAdsAccessToken && company?.metaPageAccessToken),
  };
}

export async function listMetaAdAccounts(companyId: string): Promise<MetaAdAccount[]> {
  const { token } = await getMetaAdsAccessToken(companyId);

  const data = await graphGet<{
    data?: Array<{
      id?: string;
      account_id?: string;
      name?: string;
      currency?: string;
      account_status?: number;
    }>;
  }>("/me/adaccounts", token, {
    fields: "id,account_id,name,currency,account_status",
    limit: "100",
  });

  return (data.data ?? [])
    .filter((row) => row.id && row.account_id)
    .map((row) => ({
      id: row.id!,
      accountId: row.account_id!,
      name: row.name ?? row.account_id!,
      currency: row.currency ?? null,
      status:
        row.account_status === 1
          ? "ACTIVE"
          : row.account_status === 2
            ? "DISABLED"
            : row.account_status != null
              ? String(row.account_status)
              : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveMetaAdAccount(
  companyId: string,
  adAccountId: string,
  adAccountName: string
) {
  await prisma.company.update({
    where: { id: companyId },
    data: {
      metaAdAccountId: adAccountId.replace(/^act_/, ""),
      metaAdAccountName: adAccountName,
      metaAdsConnectedAt: new Date(),
    },
  });
}

export async function saveMetaAdsAccessToken(companyId: string, accessToken: string) {
  await prisma.company.update({
    where: { id: companyId },
    data: { metaAdsAccessToken: accessToken.trim() || null },
  });
}

function parseMetaBudget(value: string | undefined) {
  if (!value) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num / 100 : null;
}

function countLeadActions(actions: Array<{ action_type?: string; value?: string }> | undefined) {
  if (!actions?.length) return 0;
  const leadTypes = new Set([
    "lead",
    "onsite_conversion.lead_grouped",
    "offsite_conversion.fb_pixel_lead",
  ]);
  return actions.reduce((sum, action) => {
    if (!action.action_type || !leadTypes.has(action.action_type)) return sum;
    return sum + Number(action.value ?? 0);
  }, 0);
}

function effectiveMetaRange(range: AdsDateRange) {
  if (!range.isAllTime) return { since: range.startDate, until: range.endDate };
  const end = new Date(`${range.endDate}T00:00:00.000Z`);
  const start = new Date(end);
  start.setUTCMonth(start.getUTCMonth() - 37);
  return { since: start.toISOString().slice(0, 10), until: range.endDate };
}

export type MetaAdsDetailedExport = {
  accountName: string;
  campaigns: AdsExportMetricRow[];
  monthlyCampaigns: AdsMonthlyRow[];
};

/** Full campaign inventory plus monthly Meta performance, including paused campaigns. */
export async function getMetaAdsDetailedExport(
  companyId: string,
  range: AdsDateRange
): Promise<MetaAdsDetailedExport> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { metaAdAccountId: true, metaAdAccountName: true },
  });
  if (!company?.metaAdAccountId) throw new MetaAdsApiError("Select a Meta ad account", 400);
  const { token } = await getMetaAdsAccessToken(companyId);
  const actId = company.metaAdAccountId.replace(/^act_/, "");
  const dates = effectiveMetaRange(range);

  type CampaignApiRow = {
    id?: string;
    name?: string;
    status?: string;
    objective?: string;
    insights?: { data?: Array<{
      spend?: string;
      impressions?: string;
      clicks?: string;
      actions?: Array<{ action_type?: string; value?: string }>;
      action_values?: Array<{ action_type?: string; value?: string }>;
    }> };
  };
  const campaignRows: CampaignApiRow[] = [];
  let campaignPath: string | null = `/act_${actId}/campaigns`;
  let campaignParams: Record<string, string> = {
    fields: `id,name,status,objective,insights.time_range({'since':'${dates.since}','until':'${dates.until}'}){spend,impressions,clicks,actions,action_values}`,
    limit: "500",
  };
  while (campaignPath) {
    const page: { data?: CampaignApiRow[]; paging?: { next?: string } } = await graphGet(
      campaignPath,
      token,
      campaignParams
    );
    campaignRows.push(...(page.data ?? []));
    campaignPath = page.paging?.next ?? null;
    campaignParams = {};
  }

  type MonthlyApiRow = {
    campaign_id?: string;
    campaign_name?: string;
    date_start?: string;
    date_stop?: string;
    spend?: string;
    impressions?: string;
    clicks?: string;
    actions?: Array<{ action_type?: string; value?: string }>;
    action_values?: Array<{ action_type?: string; value?: string }>;
  };
  const monthlyRows: MonthlyApiRow[] = [];
  let monthlyPath: string | null = `/act_${actId}/insights`;
  let monthlyParams: Record<string, string> = {
    fields: "campaign_id,campaign_name,date_start,date_stop,spend,impressions,clicks,actions,action_values",
    level: "campaign",
    time_range: JSON.stringify(dates),
    time_increment: "monthly",
    limit: "500",
  };
  while (monthlyPath) {
    const page: { data?: MonthlyApiRow[]; paging?: { next?: string } } = await graphGet(
      monthlyPath,
      token,
      monthlyParams
    );
    monthlyRows.push(...(page.data ?? []));
    monthlyPath = page.paging?.next ?? null;
    monthlyParams = {};
  }

  const campaignStatus = new Map(campaignRows.map((row) => [row.id ?? "", row.status ?? "UNKNOWN"]));
  const conversionValue = (rows: Array<{ action_type?: string; value?: string }> | undefined) =>
    (rows ?? []).reduce((sum, row) => sum + Number(row.value ?? 0), 0);
  return {
    accountName: company.metaAdAccountName ?? actId,
    campaigns: campaignRows.map((row) => {
      const insight = row.insights?.data?.[0];
      return {
        platform: "Meta Ads",
        campaignId: row.id ?? "",
        campaign: row.name ?? "Untitled campaign",
        status: row.status ?? "UNKNOWN",
        label: row.name ?? "Untitled campaign",
        secondary: row.objective ?? "",
        impressions: Number(insight?.impressions ?? 0),
        clicks: Number(insight?.clicks ?? 0),
        cost: Number(insight?.spend ?? 0),
        conversions: countLeadActions(insight?.actions),
        conversionValue: conversionValue(insight?.action_values),
        searchImpressionShare: null,
      };
    }),
    monthlyCampaigns: monthlyRows.map((row) => ({
      platform: "Meta Ads",
      campaignId: row.campaign_id ?? "",
      campaign: row.campaign_name ?? "Untitled campaign",
      status: campaignStatus.get(row.campaign_id ?? "") ?? "UNKNOWN",
      label: row.campaign_name ?? "Untitled campaign",
      month: row.date_start?.slice(0, 7) ?? "Unknown month",
      impressions: Number(row.impressions ?? 0),
      clicks: Number(row.clicks ?? 0),
      cost: Number(row.spend ?? 0),
      conversions: countLeadActions(row.actions),
      conversionValue: conversionValue(row.action_values),
      searchImpressionShare: null,
    })),
  };
}

export async function getMetaAdsSummary(
  companyId: string,
  range: AdsDateRange
): Promise<MetaAdsSummary> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { metaAdAccountId: true, metaAdAccountName: true },
  });

  if (!company?.metaAdAccountId) {
    throw new MetaAdsApiError("Select a Meta ad account", 400);
  }

  const { token } = await getMetaAdsAccessToken(companyId);
  const actId = company.metaAdAccountId.replace(/^act_/, "");
  const insightsField = metaInsightsField(range);

  const data = await graphGet<{
    data?: Array<{
      id?: string;
      name?: string;
      status?: string;
      objective?: string;
      daily_budget?: string;
      lifetime_budget?: string;
      insights?: {
        data?: Array<{
          spend?: string;
          impressions?: string;
          clicks?: string;
          actions?: Array<{ action_type?: string; value?: string }>;
        }>;
      };
    }>;
  }>(`/act_${actId}/campaigns`, token, {
    fields: `id,name,status,objective,daily_budget,lifetime_budget,${insightsField}{spend,impressions,clicks,actions}`,
    limit: "100",
  });

  const campaigns: MetaAdsCampaignRow[] = (data.data ?? []).map((row) => {
    const insight = row.insights?.data?.[0];
    return {
      id: row.id ?? "",
      name: row.name ?? "Untitled campaign",
      status: row.status ?? "UNKNOWN",
      objective: row.objective ?? null,
      dailyBudget: parseMetaBudget(row.daily_budget),
      lifetimeBudget: parseMetaBudget(row.lifetime_budget),
      spend: Number(insight?.spend ?? 0),
      impressions: Number(insight?.impressions ?? 0),
      clicks: Number(insight?.clicks ?? 0),
      conversions: countLeadActions(insight?.actions),
    };
  });

  campaigns.sort((a, b) => b.spend - a.spend);

  return {
    adAccountId: actId,
    adAccountName: company.metaAdAccountName ?? actId,
    days: range.presetDays ?? 0,
    startDate: range.startDate,
    endDate: range.endDate,
    rangeLabel: range.label,
    spend: campaigns.reduce((sum, row) => sum + row.spend, 0),
    impressions: campaigns.reduce((sum, row) => sum + row.impressions, 0),
    clicks: campaigns.reduce((sum, row) => sum + row.clicks, 0),
    conversions: campaigns.reduce((sum, row) => sum + row.conversions, 0),
    activeCampaigns: campaigns.filter((row) => row.status === "ACTIVE").length,
    campaigns,
  };
}
