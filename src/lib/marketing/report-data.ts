import type { LocalSeoChannel } from "@prisma/client";
import { format } from "date-fns";
import { fetchGbpPerformance, getCompanyAccessToken } from "@/lib/google-business/client";
import { GBP_STAR_LABELS } from "@/lib/google-business/engagement-types";
import {
  getCachedGbpReviewSummary,
  listAllGbpReviews,
  listGbpLocalPosts,
  listGbpMedia,
} from "@/lib/google-business/v4-api";
import { getSearchConsoleDashboard } from "@/lib/google-search-console/client";
import { getSerpRankings } from "@/lib/local-seo/serp-rankings-service";
import { getWebsiteAnalyticsReport } from "@/lib/marketing/website-analytics";
import type {
  MarketingReportDocument,
  MarketingReportSection,
  MarketingReportTable,
} from "@/lib/marketing/report-pdf";
import type { MarketingReportRange } from "@/lib/marketing/report-range";
import { prisma } from "@/lib/prisma";

export type MarketingReportKind = "seo" | "google-business";

const count = (value: number | null | undefined) =>
  value == null ? "Unavailable" : new Intl.NumberFormat("en-US").format(value);
const percent = (value: number | null | undefined) =>
  value == null ? "Unavailable" : `${(value * 100).toFixed(1)}%`;
const position = (value: number | null | undefined) =>
  value == null || value <= 0 ? "Not ranked" : value.toFixed(1);
const dateLabel = (value: string | Date | null | undefined) => {
  if (!value) return "Not available";
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? "Not available" : format(parsed, "MMM d, yyyy");
};

type CompanyForReport = NonNullable<Awaited<ReturnType<typeof loadCompany>>>;

async function loadCompany(companyId: string) {
  return prisma.company.findUnique({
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
      googleBusinessAccountId: true,
      googleBusinessLocationId: true,
      googleBusinessLocationTitle: true,
      organicSearchWebsiteUrl: true,
    },
  });
}

function settledValue<T>(result: PromiseSettledResult<T>) {
  return result.status === "fulfilled" ? result.value : null;
}

function settledError(result: PromiseSettledResult<unknown>, fallback: string) {
  if (result.status === "fulfilled") return null;
  return result.reason instanceof Error ? result.reason.message : fallback;
}

function withinRange(value: string | null, range: MarketingReportRange) {
  if (!value) return false;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) && timestamp >= range.start.getTime() && timestamp <= range.end.getTime();
}

function trendBucket(date: string, days: number) {
  return days <= 45 ? date : date.slice(0, 7);
}

function trendBucketLabel(bucket: string) {
  if (bucket.length === 10) return dateLabel(`${bucket}T12:00:00.000Z`);
  return format(new Date(`${bucket}-01T12:00:00.000Z`), "MMM yyyy");
}

function websiteTrendTable(
  daily: Awaited<ReturnType<typeof getWebsiteAnalyticsReport>>["daily"],
  days: number
): MarketingReportTable {
  const buckets = new Map<string, { visitors: number; pageViews: number; conversions: number }>();
  for (const row of daily) {
    const key = trendBucket(row.date, days);
    const current = buckets.get(key) ?? { visitors: 0, pageViews: 0, conversions: 0 };
    current.visitors += row.totalVisitors;
    current.pageViews += row.totalPageViews;
    current.conversions += row.conversions.total;
    buckets.set(key, current);
  }
  return {
    title: days <= 45 ? "Daily website trend" : "Monthly website trend",
    columns: [
      { label: "Period", width: 2 },
      { label: days <= 45 ? "Visitors" : "Visitor-days", align: "right" },
      { label: "Page views", align: "right" },
      { label: "Conversions", align: "right" },
    ],
    rows: [...buckets].map(([bucket, row]) => [
      trendBucketLabel(bucket),
      count(row.visitors),
      count(row.pageViews),
      count(row.conversions),
    ]),
  };
}

type GscDashboard = NonNullable<Awaited<ReturnType<typeof getSearchConsoleDashboard>>>;

function searchTrendTable(daily: GscDashboard["daily"], days: number): MarketingReportTable {
  const buckets = new Map<
    string,
    { clicks: number; impressions: number; weightedPosition: number; pages: number }
  >();
  for (const row of daily) {
    const key = trendBucket(row.date, days);
    const current = buckets.get(key) ?? { clicks: 0, impressions: 0, weightedPosition: 0, pages: 0 };
    current.clicks += row.clicks;
    current.impressions += row.impressions;
    current.weightedPosition += row.position * row.impressions;
    current.pages = Math.max(current.pages, row.pagesWithImpressions);
    buckets.set(key, current);
  }
  return {
    title: days <= 45 ? "Daily organic search trend" : "Monthly organic search trend",
    columns: [
      { label: "Period", width: 2 },
      { label: "Clicks", align: "right" },
      { label: "Impressions", align: "right" },
      { label: "CTR", align: "right" },
      { label: "Avg position", align: "right" },
    ],
    rows: [...buckets].map(([bucket, row]) => [
      trendBucketLabel(bucket),
      count(row.clicks),
      count(row.impressions),
      percent(row.impressions ? row.clicks / row.impressions : 0),
      position(row.impressions ? row.weightedPosition / row.impressions : 0),
    ]),
  };
}

async function loadRankingSnapshot(companyId: string, company: CompanyForReport, channel: LocalSeoChannel) {
  const [keywords, cities] = await Promise.all([
    prisma.localSeoKeyword.findMany({
      where: { companyId, channel },
      orderBy: [{ sortOrder: "asc" }, { keyword: "asc" }],
      select: { keyword: true },
    }),
    prisma.localSeoTargetCity.findMany({
      where: { companyId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        serpApiId: true,
        name: true,
        canonicalName: true,
        latitude: true,
        longitude: true,
      },
    }),
  ]);
  const websiteUrl = company.organicSearchWebsiteUrl ?? company.website;
  const trackedName = channel === "GBP"
    ? company.googleBusinessLocationTitle ?? company.name
    : websiteUrl ?? company.name;
  return Promise.all(
    keywords.map(({ keyword }) =>
      getSerpRankings({
        companyId,
        channel,
        keyword,
        trackedName,
        websiteUrl,
        cities,
        refresh: false,
      })
    )
  );
}

function rankingSection(
  title: string,
  description: string,
  snapshots: Awaited<ReturnType<typeof loadRankingSnapshot>> | null,
  error: string | null
): MarketingReportSection {
  const rows = (snapshots ?? []).flatMap((snapshot) =>
    snapshot.cities.map((city) => [
      snapshot.keyword,
      city.cityName,
      city.ourRank == null ? "Not in tracked results" : `#${city.ourRank}`,
      city.topBusinesses.slice(0, 3).map((business) => `${business.rank}. ${business.name}`).join("; ") || "No cached result",
      snapshot.source === "mock" ? "Sample data" : dateLabel(snapshot.updatedAt),
    ])
  );
  const sources = new Set((snapshots ?? []).map((snapshot) => snapshot.source));
  return {
    title,
    description,
    tables: [{
      columns: [
        { label: "Keyword", width: 1.7 },
        { label: "City", width: 1.5 },
        { label: "Tracked rank", width: 1.25 },
        { label: "Top 3 results", width: 3.2 },
        { label: "Snapshot", width: 1.3 },
      ],
      rows,
      emptyMessage: "No keywords or target cities are configured for this map.",
    }],
    notes: [
      "Map rankings are point-in-time snapshots and are not limited to the report period.",
      ...(sources.has("mock") ? ["Sample map data is shown because live SerpAPI rankings are not configured."] : []),
      ...(error ? [`Map ranking data unavailable: ${error}`] : []),
    ],
    pageBreakBefore: true,
  };
}

function rankedTable(title: string, rows: Array<{ label: string; count: number }>): MarketingReportTable {
  return {
    title,
    columns: [
      { label: "Label", width: 4 },
      { label: "Count", width: 1, align: "right" },
    ],
    rows: rows.map((row) => [row.label.replace(/_/g, " "), count(row.count)]),
    emptyMessage: `No ${title.toLowerCase()} data in this period.`,
  };
}

async function buildSeoReport(
  companyId: string,
  company: CompanyForReport,
  range: MarketingReportRange
): Promise<MarketingReportSection[]> {
  const results = await Promise.allSettled([
    getWebsiteAnalyticsReport(companyId, { from: range.start, to: range.end }),
    getSearchConsoleDashboard(companyId, { startDate: range.startDate, endDate: range.endDate }),
    loadRankingSnapshot(companyId, company, "ORGANIC"),
    prisma.seoTask.findMany({
      where: { companyId },
      orderBy: [{ completed: "asc" }, { priority: "asc" }, { createdAt: "desc" }],
      select: {
        title: true,
        category: true,
        priority: true,
        completed: true,
        completedAt: true,
        description: true,
      },
    }),
  ] as const);
  const website = settledValue(results[0]);
  const search = settledValue(results[1]);
  const rankings = settledValue(results[2]);
  const tasks = settledValue(results[3]) ?? [];

  const executive: MarketingReportSection = {
    title: "Executive summary",
    description: "A combined view of first-party website activity and Google organic search performance.",
    metrics: [
      { label: "Website visitors", value: count(website?.totalVisitors) },
      { label: "Page views", value: count(website?.totalPageViews) },
      { label: "Website conversions", value: count(website?.conversions.total) },
      { label: "Organic conversions", value: count(website?.conversions.organicConversions) },
      { label: "Google search clicks", value: count(search?.overview.clicks) },
      { label: "Google impressions", value: count(search?.overview.impressions) },
      { label: "Search CTR", value: percent(search?.overview.ctr) },
      { label: "Average position", value: position(search?.overview.position) },
    ],
    notes: [
      ...(settledError(results[0], "Website analytics unavailable") ? [`Website analytics unavailable: ${settledError(results[0], "Website analytics unavailable")}`] : []),
      ...(settledError(results[1], "Search Console unavailable") ? [`Search Console unavailable: ${settledError(results[1], "Search Console unavailable")}`] : []),
    ],
  };

  const websiteSection: MarketingReportSection = {
    title: "Website analytics",
    description: "First-party traffic, engagement, attribution, and conversion activity for the selected period.",
    metrics: website ? [
      { label: "Visitors", value: count(website.totalVisitors) },
      { label: "Visits", value: count(website.totalSessions) },
      { label: "Phone clicks", value: count(website.conversions.phoneClicks) },
      { label: "SMS clicks", value: count(website.conversions.smsClicks) },
      { label: "Form submissions", value: count(website.conversions.formSubmits) },
      { label: "Bookings completed", value: count(website.conversions.bookingCompleted) },
      { label: "Unmatched phone requests (excluded)", value: count(website.unmatchedClicks.phone) },
      { label: "Unmatched SMS requests (excluded)", value: count(website.unmatchedClicks.sms) },
      { label: "50% homepage scrolls", value: count(website.homepage.scroll50) },
      {
        label: "Average homepage dwell",
        value: website.homepage.avgDwellSeconds == null ? "Unavailable" : `${website.homepage.avgDwellSeconds}s`,
      },
    ] : undefined,
    tables: website ? [
      websiteTrendTable(website.daily, range.days),
      rankedTable("Top pages", website.topPages),
      rankedTable("Top landing pages", website.topLandingPages),
      rankedTable("Visits by source", website.topSourceBuckets),
      rankedTable("AI referral landing pages", website.aiLandingPages),
      rankedTable("UTM sources", website.topUtmSources),
      rankedTable("UTM campaigns", website.topUtmCampaigns),
    ] : [],
    notes: website ? [] : ["Website analytics were not available for this report."],
    pageBreakBefore: true,
  };

  const searchSection: MarketingReportSection = {
    title: "Google Search Console",
    description: search
      ? `${search.overview.siteUrl} | ${search.overview.startDate} through ${search.overview.endDate}`
      : "Organic search data from the connected Google Search Console property.",
    metrics: search ? [
      { label: "Clicks", value: count(search.overview.clicks) },
      { label: "Impressions", value: count(search.overview.impressions) },
      { label: "Click-through rate", value: percent(search.overview.ctr) },
      { label: "Average position", value: position(search.overview.position) },
      { label: "Pages with impressions", value: count(search.overview.pagesWithImpressions) },
      { label: "Sitemaps", value: count(search.sitemaps.length) },
    ] : undefined,
    tables: search ? [
      searchTrendTable(search.daily, range.days),
      {
        title: "Top search queries",
        columns: [
          { label: "Query", width: 3.3 },
          { label: "Clicks", align: "right" },
          { label: "Impressions", align: "right" },
          { label: "CTR", align: "right" },
          { label: "Position", align: "right" },
        ],
        rows: search.queries.map((row) => [row.query, count(row.clicks), count(row.impressions), percent(row.ctr), position(row.position)]),
        emptyMessage: "No search query data in this period.",
      },
      {
        title: "Top pages in Google Search",
        columns: [
          { label: "Page", width: 3.3 },
          { label: "Clicks", align: "right" },
          { label: "Impressions", align: "right" },
          { label: "CTR", align: "right" },
          { label: "Position", align: "right" },
        ],
        rows: search.pages.map((row) => [row.page, count(row.clicks), count(row.impressions), percent(row.ctr), position(row.position)]),
        emptyMessage: "No page performance data in this period.",
      },
      {
        title: "Sitemaps",
        columns: [
          { label: "Sitemap", width: 3 },
          { label: "Last submitted" },
          { label: "Warnings", align: "right" },
          { label: "Errors", align: "right" },
        ],
        rows: search.sitemaps.map((row) => [row.path, dateLabel(row.lastSubmitted), count(row.warnings ?? 0), count(row.errors ?? 0)]),
        emptyMessage: "No sitemaps were returned by Search Console.",
      },
    ] : [],
    notes: search?.pageTrendLimited
      ? ["Daily page coverage reached Google's row limit; headline totals and top-page tables remain available."]
      : search ? [] : ["Search Console was not available for this report."],
    pageBreakBefore: true,
  };

  const taskSection: MarketingReportSection = {
    title: "SEO action plan",
    description: "Current recommendations and completed work maintained on the SEO dashboard.",
    tables: [{
      columns: [
        { label: "Status" },
        { label: "Priority" },
        { label: "Category", width: 1.2 },
        { label: "Task", width: 2.2 },
        { label: "Details", width: 3 },
      ],
      rows: tasks.map((task) => [
        task.completed ? "Completed" : "Open",
        String(task.priority),
        task.category ?? "Other",
        task.title,
        task.completedAt ? `${task.description} Completed ${dateLabel(task.completedAt)}.` : task.description,
      ]),
      emptyMessage: "No SEO tasks have been created yet.",
    }],
    pageBreakBefore: true,
  };

  return [
    executive,
    websiteSection,
    searchSection,
    rankingSection(
      "Local organic ranking map data",
      "The same configured keywords, target cities, tracked ranks, and top local search results used by the SEO map.",
      rankings,
      settledError(results[2], "Ranking data unavailable")
    ),
    taskSection,
  ];
}

async function buildGoogleBusinessReport(
  companyId: string,
  company: CompanyForReport,
  range: MarketingReportRange
): Promise<MarketingReportSection[]> {
  const connected = Boolean(company.googleBusinessAccountId && company.googleBusinessLocationId);
  const performancePromise = connected
    ? getCompanyAccessToken(companyId).then((token) =>
        fetchGbpPerformance(
          token,
          company.googleBusinessLocationId!,
          company.googleBusinessLocationTitle ?? company.googleBusinessLocationId!,
          { startDate: range.startDate, endDate: range.endDate }
        )
      )
    : Promise.reject(new Error("Google Business Profile is not connected or no location is selected"));
  const reviewSummaryPromise = connected
    ? getCachedGbpReviewSummary(
        companyId,
        company.googleBusinessAccountId!,
        company.googleBusinessLocationId!
      )
    : Promise.reject(new Error("Google Business Profile reviews are unavailable"));
  const reviewsPromise = connected
    ? listAllGbpReviews(companyId, company.googleBusinessAccountId!, company.googleBusinessLocationId!)
    : Promise.reject(new Error("Google Business Profile reviews are unavailable"));
  const postsPromise = connected
    ? listGbpLocalPosts(companyId, company.googleBusinessAccountId!, company.googleBusinessLocationId!)
    : Promise.reject(new Error("Google Business Profile posts are unavailable"));
  const mediaPromise = connected
    ? listGbpMedia(companyId, company.googleBusinessAccountId!, company.googleBusinessLocationId!)
    : Promise.reject(new Error("Google Business Profile media is unavailable"));

  const results = await Promise.allSettled([
    performancePromise,
    reviewSummaryPromise,
    reviewsPromise,
    postsPromise,
    mediaPromise,
    loadRankingSnapshot(companyId, company, "GBP"),
  ] as const);
  const performance = settledValue(results[0]);
  const reviewSummary = settledValue(results[1]);
  const reviewList = settledValue(results[2]);
  const posts = (settledValue(results[3]) ?? []).filter((post) => withinRange(post.createTime, range));
  const media = (settledValue(results[4]) ?? []).filter((item) => withinRange(item.createTime, range));
  const rankings = settledValue(results[5]);
  const reviews = (reviewList?.reviews ?? []).filter((review) => withinRange(review.createTime, range));
  const replied = reviews.filter((review) => Boolean(review.reply)).length;
  const periodRating = reviews.length
    ? reviews.reduce((sum, review) => sum + (GBP_STAR_LABELS[review.starRating] ?? 0), 0) / reviews.length
    : null;
  const metric = (name: string) => performance?.metrics.find((item) => item.metric === name)?.total;

  const overview: MarketingReportSection = {
    title: "Executive summary",
    description: company.googleBusinessLocationTitle
      ? `Google Business Profile performance for ${company.googleBusinessLocationTitle}.`
      : "Google Business Profile performance for the selected location.",
    metrics: [
      { label: "Profile views", value: count(performance?.totals.impressions) },
      { label: "Customer actions", value: count(performance?.totals.interactions) },
      { label: "Call clicks", value: count(metric("CALL_CLICKS")) },
      { label: "Website clicks", value: count(metric("WEBSITE_CLICKS")) },
      { label: "Direction requests", value: count(metric("BUSINESS_DIRECTION_REQUESTS")) },
      { label: "Reviews in period", value: count(reviews.length) },
      { label: "Average rating in period", value: periodRating == null ? "No new reviews" : periodRating.toFixed(1) },
      { label: "Posts published", value: count(posts.length) },
    ],
    notes: [
      ...(settledError(results[0], "Performance unavailable") ? [`Performance unavailable: ${settledError(results[0], "Performance unavailable")}`] : []),
      ...(settledError(results[2], "Reviews unavailable") ? [`Review detail unavailable: ${settledError(results[2], "Reviews unavailable")}`] : []),
    ],
  };

  const performanceRows = new Map<string, Record<string, number>>();
  for (const series of performance?.metrics ?? []) {
    for (const value of series.dailyValues) {
      const key = trendBucket(value.date, range.days);
      const row = performanceRows.get(key) ?? {};
      row[series.metric] = (row[series.metric] ?? 0) + value.value;
      performanceRows.set(key, row);
    }
  }
  const performanceSection: MarketingReportSection = {
    title: "Profile performance",
    description: performance
      ? `${performance.startDate} through ${performance.endDate}; Search and Maps activity from Google Business Profile.`
      : "Search and Maps activity from Google Business Profile.",
    metrics: performance?.metrics.map((item) => ({ label: item.label, value: count(item.total) })),
    tables: performance ? [{
      title: range.days <= 45 ? "Daily performance trend" : "Monthly performance trend",
      columns: [
        { label: "Period", width: 2 },
        { label: "Views", align: "right" },
        { label: "Calls", align: "right" },
        { label: "Website clicks", align: "right" },
        { label: "Directions", align: "right" },
        { label: "Messages", align: "right" },
      ],
      rows: [...performanceRows].map(([bucket, row]) => [
        trendBucketLabel(bucket),
        count(
          (row.BUSINESS_IMPRESSIONS_DESKTOP_MAPS ?? 0) +
          (row.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH ?? 0) +
          (row.BUSINESS_IMPRESSIONS_MOBILE_MAPS ?? 0) +
          (row.BUSINESS_IMPRESSIONS_MOBILE_SEARCH ?? 0)
        ),
        count(row.CALL_CLICKS ?? 0),
        count(row.WEBSITE_CLICKS ?? 0),
        count(row.BUSINESS_DIRECTION_REQUESTS ?? 0),
        count(row.BUSINESS_CONVERSATIONS ?? 0),
      ]),
    }] : [],
    notes: performance ? [] : ["Google Business Profile performance data was not available."],
    pageBreakBefore: true,
  };

  const reviewSection: MarketingReportSection = {
    title: "Reviews",
    description: "Current profile reputation plus every review returned by Google in the selected period.",
    metrics: [
      { label: "Current total reviews", value: count(reviewSummary?.totalReviewCount) },
      { label: "Current average rating", value: reviewSummary?.averageRating == null ? "Unavailable" : reviewSummary.averageRating.toFixed(1) },
      { label: "New reviews in period", value: count(reviews.length) },
      { label: "Reply rate in period", value: percent(reviews.length ? replied / reviews.length : 0) },
    ],
    tables: [
      {
        title: "Current rating breakdown",
        columns: [
          { label: "Stars", width: 2 },
          { label: "Reviews", align: "right" },
          { label: "New in last 7 days", align: "right" },
        ],
        rows: (reviewSummary?.byStar ?? []).map((row) => [String(row.stars), count(row.count), count(row.newLast7Days)]),
        emptyMessage: "The current rating breakdown was not available.",
      },
      {
        title: "Reviews in selected period",
        columns: [
          { label: "Date", width: 1.2 },
          { label: "Reviewer", width: 1.4 },
          { label: "Rating", width: 0.8 },
          { label: "Reply", width: 0.9 },
          { label: "Comment", width: 4.2 },
        ],
        rows: reviews.map((review) => [
          dateLabel(review.createTime),
          review.reviewerName,
          `${GBP_STAR_LABELS[review.starRating] ?? 0} stars`,
          review.reply ? "Replied" : "No reply",
          review.comment ?? "No written comment",
        ]),
        emptyMessage: "No reviews were posted in this period.",
      },
    ],
    notes: reviewList && !reviewList.complete
      ? ["Google returned a partial review list after the maximum pagination window; totals may exceed the detailed rows."]
      : [],
    pageBreakBefore: true,
  };

  const engagementSection: MarketingReportSection = {
    title: "Posts and profile media",
    description: "Google Business Profile content created during the selected period.",
    metrics: [
      { label: "Posts in period", value: count(posts.length) },
      { label: "Photos/media in period", value: count(media.length) },
    ],
    tables: [
      {
        title: "Posts",
        columns: [
          { label: "Date", width: 1.2 },
          { label: "State", width: 1 },
          { label: "Post", width: 5 },
        ],
        rows: posts.map((post) => [dateLabel(post.createTime), post.state?.replace(/_/g, " ") ?? "Unknown", post.summary]),
        emptyMessage: "No Google posts were published in this period.",
      },
      {
        title: "Profile media",
        columns: [
          { label: "Date", width: 1.2 },
          { label: "Category", width: 1.6 },
          { label: "Format", width: 1.2 },
          { label: "Google resource", width: 3.5 },
        ],
        rows: media.map((item) => [
          dateLabel(item.createTime),
          item.category?.replace(/_/g, " ") ?? "Uncategorized",
          item.mediaFormat,
          item.name,
        ]),
        emptyMessage: "No profile media was added in this period.",
      },
    ],
    notes: [
      ...(settledError(results[3], "Posts unavailable") ? [`Posts unavailable: ${settledError(results[3], "Posts unavailable")}`] : []),
      ...(settledError(results[4], "Media unavailable") ? [`Media unavailable: ${settledError(results[4], "Media unavailable")}`] : []),
    ],
    pageBreakBefore: true,
  };

  return [
    overview,
    performanceSection,
    reviewSection,
    engagementSection,
    rankingSection(
      "Local pack ranking map data",
      "The same configured GBP keywords, target cities, tracked local-pack ranks, and top businesses used by the map.",
      rankings,
      settledError(results[5], "Ranking data unavailable")
    ),
  ];
}

export async function loadMarketingReportDocument(
  companyId: string,
  kind: MarketingReportKind,
  range: MarketingReportRange
): Promise<MarketingReportDocument> {
  const company = await loadCompany(companyId);
  if (!company) throw new Error("Company not found");
  const sections = kind === "seo"
    ? await buildSeoReport(companyId, company, range)
    : await buildGoogleBusinessReport(companyId, company, range);
  return {
    title: kind === "seo" ? "SEO Performance Report" : "Google Business Profile Report",
    company,
    periodLabel: range.label,
    generatedAt: new Date(),
    sections,
  };
}

