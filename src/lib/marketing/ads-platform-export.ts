import type { AdsDateRange } from "@/lib/marketing/ads-date-range";
import { googleAdsDateClause } from "@/lib/marketing/ads-date-range";
import {
  getGoogleAdsAccessToken,
  getSelectedGoogleAdsAccount,
  googleAdsSearchAll,
} from "@/lib/google-ads/client";

export type AdsExportMetricRow = {
  platform: string;
  campaignId: string;
  campaign: string;
  status: string;
  adGroup?: string;
  label: string;
  secondary?: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
  searchImpressionShare: number | null;
};

export type AdsMonthlyRow = AdsExportMetricRow & { month: string };

export type GoogleAdsDetailedExport = {
  accountName: string;
  searchTerms: AdsExportMetricRow[];
  keywords: AdsExportMetricRow[];
  campaigns: AdsExportMetricRow[];
  geographic: AdsExportMetricRow[];
  landingPages: AdsExportMetricRow[];
  monthlyCampaigns: AdsMonthlyRow[];
  errors: string[];
};

type Metrics = {
  costMicros?: string;
  impressions?: string;
  clicks?: string;
  conversions?: number;
  conversionsValue?: number;
  searchImpressionShare?: number;
};

function number(value: string | number | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function metricValues(metrics?: Metrics) {
  return {
    impressions: number(metrics?.impressions),
    clicks: number(metrics?.clicks),
    cost: number(metrics?.costMicros) / 1_000_000,
    conversions: number(metrics?.conversions),
    conversionValue: number(metrics?.conversionsValue),
    searchImpressionShare: metrics?.searchImpressionShare == null
      ? null
      : number(metrics.searchImpressionShare),
  };
}

function base(row: {
  campaign?: { id?: string; name?: string; status?: string };
  metrics?: Metrics;
}) {
  return {
    platform: "Google Ads",
    campaignId: String(row.campaign?.id ?? ""),
    campaign: row.campaign?.name ?? "Unknown campaign",
    status: row.campaign?.status ?? "UNKNOWN",
    ...metricValues(row.metrics),
  };
}

export async function getGoogleAdsDetailedExport(
  companyId: string,
  range: AdsDateRange
): Promise<GoogleAdsDetailedExport> {
  const [accessToken, account] = await Promise.all([
    getGoogleAdsAccessToken(companyId),
    getSelectedGoogleAdsAccount(companyId),
  ]);
  const dateClause = googleAdsDateClause(range);
  const errors: string[] = [];
  const query = async <T>(label: string, gaql: string) => {
    try {
      return await googleAdsSearchAll<T>(
        accessToken,
        account.customerId,
        gaql,
        account.loginCustomerId,
        { maxPages: 100 }
      );
    } catch (error) {
      errors.push(`${label}: ${error instanceof Error ? error.message : "Google Ads query failed"}`);
      return [] as T[];
    }
  };

  type SearchTermResult = {
    campaign?: { id?: string; name?: string; status?: string };
    adGroup?: { name?: string };
    searchTermView?: { searchTerm?: string; status?: string };
    metrics?: Metrics;
  };
  type KeywordResult = {
    campaign?: { id?: string; name?: string; status?: string };
    adGroup?: { name?: string };
    adGroupCriterion?: {
      status?: string;
      keyword?: { text?: string; matchType?: string };
    };
    metrics?: Metrics;
  };
  type CampaignResult = {
    campaign?: { id?: string; name?: string; status?: string; advertisingChannelType?: string };
    metrics?: Metrics;
  };
  type GeoResult = {
    campaign?: { id?: string; name?: string; status?: string };
    geographicView?: { locationType?: string };
    segments?: { geoTargetCity?: string; geoTargetRegion?: string; geoTargetCountry?: string };
    metrics?: Metrics;
  };
  type LandingResult = {
    campaign?: { id?: string; name?: string; status?: string };
    landingPageView?: { unexpandedFinalUrl?: string };
    metrics?: Metrics;
  };
  type MonthlyResult = CampaignResult & { segments?: { month?: string } };

  const [searchTermRows, keywordRows, campaignRows, geoRows, landingRows, monthlyRows] =
    await Promise.all([
      query<SearchTermResult>("Search terms", `
        SELECT campaign.id, campaign.name, campaign.status, ad_group.name,
          search_term_view.search_term, search_term_view.status,
          metrics.impressions, metrics.clicks, metrics.cost_micros,
          metrics.conversions, metrics.conversions_value
        FROM search_term_view
        WHERE ${dateClause} AND campaign.status != 'REMOVED'
        ORDER BY metrics.cost_micros DESC`),
      query<KeywordResult>("Keywords", `
        SELECT campaign.id, campaign.name, campaign.status, ad_group.name,
          ad_group_criterion.status, ad_group_criterion.keyword.text,
          ad_group_criterion.keyword.match_type, metrics.impressions, metrics.clicks,
          metrics.cost_micros, metrics.conversions, metrics.conversions_value,
          metrics.search_impression_share
        FROM keyword_view
        WHERE ${dateClause} AND campaign.status != 'REMOVED'
        ORDER BY metrics.cost_micros DESC`),
      query<CampaignResult>("Campaigns", `
        SELECT campaign.id, campaign.name, campaign.status,
          campaign.advertising_channel_type, metrics.impressions, metrics.clicks,
          metrics.cost_micros, metrics.conversions, metrics.conversions_value,
          metrics.search_impression_share
        FROM campaign
        WHERE ${dateClause} AND campaign.status != 'REMOVED'
        ORDER BY metrics.cost_micros DESC`),
      query<GeoResult>("Geographic performance", `
        SELECT campaign.id, campaign.name, campaign.status,
          geographic_view.location_type, segments.geo_target_city,
          segments.geo_target_region, segments.geo_target_country,
          metrics.impressions, metrics.clicks, metrics.cost_micros,
          metrics.conversions, metrics.conversions_value,
          metrics.search_impression_share
        FROM geographic_view
        WHERE ${dateClause} AND campaign.status != 'REMOVED'
        ORDER BY metrics.cost_micros DESC`),
      query<LandingResult>("Landing pages", `
        SELECT campaign.id, campaign.name, campaign.status,
          landing_page_view.unexpanded_final_url, metrics.impressions,
          metrics.clicks, metrics.cost_micros, metrics.conversions,
          metrics.conversions_value, metrics.search_impression_share
        FROM landing_page_view
        WHERE ${dateClause} AND campaign.status != 'REMOVED'
        ORDER BY metrics.cost_micros DESC`),
      query<MonthlyResult>("Monthly campaign performance", `
        SELECT segments.month, campaign.id, campaign.name, campaign.status,
          campaign.advertising_channel_type, metrics.impressions, metrics.clicks,
          metrics.cost_micros, metrics.conversions, metrics.conversions_value,
          metrics.search_impression_share
        FROM campaign
        WHERE ${dateClause} AND campaign.status != 'REMOVED'
        ORDER BY segments.month ASC, metrics.cost_micros DESC`),
    ]);

  const geoResources = [...new Set(geoRows.flatMap((row) => [
    row.segments?.geoTargetCity,
    row.segments?.geoTargetRegion,
    row.segments?.geoTargetCountry,
  ]).filter((value): value is string => Boolean(value && /^geoTargetConstants\/\d+$/.test(value))))];
  const geoNames = new Map<string, string>();
  for (let index = 0; index < geoResources.length; index += 200) {
    const batch = geoResources.slice(index, index + 200);
    const constants = await query<{
      geoTargetConstant?: { resourceName?: string; name?: string; canonicalName?: string };
    }>("Geographic names", `
      SELECT geo_target_constant.resource_name, geo_target_constant.name,
        geo_target_constant.canonical_name
      FROM geo_target_constant
      WHERE geo_target_constant.resource_name IN (${batch.map((value) => `'${value}'`).join(",")})`);
    for (const row of constants) {
      const resource = row.geoTargetConstant?.resourceName;
      if (resource) geoNames.set(resource, row.geoTargetConstant?.canonicalName ?? row.geoTargetConstant?.name ?? resource);
    }
  }

  return {
    accountName: account.customerName,
    searchTerms: searchTermRows.map((row) => ({
      ...base(row),
      adGroup: row.adGroup?.name,
      label: row.searchTermView?.searchTerm ?? "Unknown search term",
      secondary: row.searchTermView?.status ?? "",
    })),
    keywords: keywordRows.map((row) => ({
      ...base(row),
      adGroup: row.adGroup?.name,
      label: row.adGroupCriterion?.keyword?.text ?? "Unknown keyword",
      secondary: [row.adGroupCriterion?.keyword?.matchType, row.adGroupCriterion?.status].filter(Boolean).join(" | "),
    })),
    campaigns: campaignRows.map((row) => ({
      ...base(row),
      label: row.campaign?.name ?? "Unknown campaign",
      secondary: row.campaign?.advertisingChannelType ?? "",
    })),
    geographic: geoRows.map((row) => {
      const city = row.segments?.geoTargetCity;
      const region = row.segments?.geoTargetRegion;
      const country = row.segments?.geoTargetCountry;
      return {
        ...base(row),
        label: [city && geoNames.get(city), region && geoNames.get(region), country && geoNames.get(country)]
          .filter(Boolean)
          .join(" | ") || city || region || country || "Unknown location",
        secondary: row.geographicView?.locationType ?? "Matched location",
      };
    }),
    landingPages: landingRows.map((row) => ({
      ...base(row),
      label: row.landingPageView?.unexpandedFinalUrl ?? "Unknown landing page",
    })),
    monthlyCampaigns: monthlyRows.map((row) => ({
      ...base(row),
      month: row.segments?.month ?? "Unknown month",
      label: row.campaign?.name ?? "Unknown campaign",
      secondary: row.campaign?.advertisingChannelType ?? "",
    })),
    errors,
  };
}

