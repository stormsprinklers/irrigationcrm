"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { format } from "date-fns";
import { ExternalLink, Globe, Loader2, RefreshCw, Search, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  MarketingMetricGrid,
  MarketingSectionCard,
} from "@/components/marketing/MarketingMetricGrid";
import type {
  GscConnectionStatus,
  GscDashboardData,
  GscIndexCoverageData,
  GscSite,
} from "@/lib/google-search-console/types";

function formatCount(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}

function formatPercent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

function formatPosition(value: number) {
  return value > 0 ? value.toFixed(1) : "—";
}

function formatPageUrl(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.pathname === "/" ? parsed.hostname : `${parsed.hostname}${parsed.pathname}`;
  } catch {
    return url;
  }
}

function trustedInspectionLink(link: string | null) {
  if (!link) return null;
  try {
    const url = new URL(link);
    return url.protocol === "https:" && url.hostname === "search.google.com" && url.pathname.startsWith("/search-console/") ? url.href : null;
  } catch {
    return null;
  }
}

export function SearchConsolePanel() {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<GscConnectionStatus | null>(null);
  const [sites, setSites] = useState<GscSite[]>([]);
  const [dashboard, setDashboard] = useState<GscDashboardData | null>(null);
  const [indexCoverage, setIndexCoverage] = useState<GscIndexCoverageData | null>(null);
  const [websiteConversions, setWebsiteConversions] = useState<number | null>(null);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [loadingSites, setLoadingSites] = useState(false);
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [loadingIndexCoverage, setLoadingIndexCoverage] = useState(false);
  const [savingSite, setSavingSite] = useState(false);
  const [dashboardError, setDashboardError] = useState("");
  const [indexCoverageError, setIndexCoverageError] = useState("");
  const [permissionError, setPermissionError] = useState(false);
  const [conversionTrend, setConversionTrend] = useState<{ date: string; value: number }[]>([]);

  const redirectUri =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/marketing/search-console/callback`
      : "/api/marketing/search-console/callback";

  const loadStatus = useCallback(async () => {
    const res = await fetch("/api/marketing/search-console/status");
    if (res.ok) setStatus(await res.json());
  }, []);

  const loadSites = useCallback(async () => {
    setLoadingSites(true);
    try {
      const res = await fetch("/api/marketing/search-console/sites");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load Search Console properties");
      setSites(data.sites ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load properties");
      setSites([]);
    } finally {
      setLoadingSites(false);
    }
  }, []);

  const loadDashboard = useCallback(async (rangeDays: number) => {
    setLoadingDashboard(true);
    setDashboardError("");
    setPermissionError(false);
    try {
      const res = await fetch(`/api/marketing/search-console/dashboard?days=${rangeDays}`);
      const data = await res.json();
      if (!res.ok) { setPermissionError(res.status === 403); throw new Error(data.error ?? "Failed to load Search Console data"); }
      setDashboard(data as GscDashboardData);
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : "Search Console unavailable");
      toast.error(err instanceof Error ? err.message : "Failed to load Search Console data");
      setDashboard(null);
    } finally {
      setLoadingDashboard(false);
    }
  }, []);

  const loadWebsiteConversions = useCallback(async (rangeDays: number) => {
    try {
      const res = await fetch(`/api/marketing/website-analytics/dashboard?days=${rangeDays}`);
      if (res.ok) {
        const data = await res.json();
        setWebsiteConversions(data.conversions?.organicConversions ?? 0);
        setConversionTrend((data.daily ?? []).map((r: { date: string; conversions: { organicConversions: number } }) => ({ date: r.date, value: r.conversions.organicConversions })));
      }
    } catch {
      /* optional */
    }
  }, []);

  const loadIndexCoverage = useCallback(async () => {
    setLoadingIndexCoverage(true);
    setIndexCoverageError("");
    setIndexCoverage(null);
    try {
      let offset: number | null = 0;
      let combined: GscIndexCoverageData | null = null;
      while (offset !== null) {
        const res = await fetch(`/api/marketing/search-console/index-coverage?offset=${offset}`);
        const raw = await res.text();
        let data: GscIndexCoverageData & { error?: string };
        try {
          data = JSON.parse(raw);
        } catch {
          throw new Error("Search Console coverage check timed out or returned an invalid response. Please try again.");
        }
        if (!res.ok) throw new Error(data.error ?? "Failed to check index coverage");
        combined = combined ? {
          ...(combined as GscIndexCoverageData),
          discoveredCount: data.discoveredCount,
          checkedCount: combined.checkedCount + data.checkedCount,
          excludedNoindexCount: combined.excludedNoindexCount + data.excludedNoindexCount,
          inspectionErrorCount: combined.inspectionErrorCount + data.inspectionErrorCount,
          notIndexedPages: [...combined.notIndexedPages, ...data.notIndexedPages],
          nextOffset: data.nextOffset,
        } : data;
        setIndexCoverage(combined);
        if (data.nextOffset !== null && data.nextOffset <= offset) throw new Error("Search Console coverage check stopped unexpectedly. Please try again.");
        offset = data.nextOffset;
      }
    } catch (err) {
      setIndexCoverageError(err instanceof Error ? err.message : "Index coverage unavailable");
    } finally {
      setLoadingIndexCoverage(false);
    }
  }, []);

  useEffect(() => {
    const connected = searchParams.get("connected");
    const error = searchParams.get("error");
    if (connected) toast.success("Google Search Console connected");
    if (error) {
      const decoded = decodeURIComponent(error);
      if (decoded.includes("unauthorized_client")) {
        toast.error(
          "Google OAuth client mismatch. Set GOOGLE_OAUTH_CLIENT_ID/SECRET to your Search Console OAuth client (not the GBP client), redeploy, disconnect Search Console, then connect again.",
          { duration: 14000 }
        );
      } else {
        toast.error(decoded, { duration: 10000 });
      }
    }
  }, [searchParams]);

  useEffect(() => {
    loadStatus()
      .catch(() => toast.error("Failed to load Search Console status"))
      .finally(() => setLoading(false));
  }, [loadStatus]);

  useEffect(() => {
    if (!status?.connected) return;
    void loadSites();
  }, [status?.connected, loadSites]);

  useEffect(() => {
    if (!status?.connected || !status.siteUrl) return;
    void loadDashboard(days);
    void loadWebsiteConversions(days);
  }, [status?.connected, status?.siteUrl, days, loadDashboard, loadWebsiteConversions]);

  useEffect(() => {
    if (!status?.connected || !status.siteUrl) return;
    void loadIndexCoverage();
  }, [status?.connected, status?.siteUrl, loadIndexCoverage]);

  async function saveSite(siteUrl: string) {
    setSavingSite(true);
    try {
      const res = await fetch("/api/marketing/search-console/site", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to save property");
      toast.success("Search Console property saved");
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save property");
    } finally {
      setSavingSite(false);
    }
  }

  async function disconnect() {
    const res = await fetch("/api/marketing/search-console", { method: "DELETE" });
    if (!res.ok) {
      toast.error("Failed to disconnect");
      return;
    }
    setDashboard(null);
    setSites([]);
    await loadStatus();
    toast.success("Disconnected Google Search Console");
  }

  if (loading) {
    return <p className="text-sm text-muted-foreground">Loading Search Console...</p>;
  }

  if (!status) {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">
          Could not load Search Console status.{" "}
          <button type="button" className="text-primary underline" onClick={() => loadStatus()}>
            Try again
          </button>
        </CardContent>
      </Card>
    );
  }

  if (!status.configured) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Search className="h-5 w-5" />
            Google Search Console
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            Server OAuth credentials are required before you can connect Search Console. Use your
            general Google OAuth client (not the GBP-only client).
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <code className="text-xs">GOOGLE_OAUTH_CLIENT_ID</code>:{" "}
              {status.oauthEnv.hasClientId ? "detected" : "missing"}
            </li>
            <li>
              <code className="text-xs">GOOGLE_OAUTH_CLIENT_SECRET</code>:{" "}
              {status.oauthEnv.hasClientSecret ? "detected" : "missing"}
            </li>
          </ul>
          <p className="text-xs text-muted-foreground">
            If you use a separate OAuth client for Google Business Profile, set{" "}
            <code>GOOGLE_BUSINESS_OAUTH_CLIENT_ID</code> and{" "}
            <code>GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET</code> for GBP only.
          </p>
          <p>
            Add this authorized redirect URI on your OAuth client:{" "}
            <code className="text-xs">{redirectUri}</code>
          </p>
        </CardContent>
      </Card>
    );
  }

  if (!status.connected) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Search className="h-5 w-5" />
            Google Search Console
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Connect Search Console to show clicks, impressions, CTR, average position, top queries,
            and landing pages in this dashboard.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Redirect URI for Google Cloud OAuth client:{" "}
            <code className="text-xs">{redirectUri}</code>
          </p>
          <Button asChild>
            <a href="/api/marketing/search-console">
              <Globe className="mr-2 h-4 w-4" />
              Connect Search Console
            </a>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const overview = dashboard?.overview;
  const sitemapErrors = dashboard?.sitemaps.reduce((sum, item) => sum + (item.errors ?? 0), 0) ?? 0;
  const sitemapWarnings = dashboard?.sitemaps.reduce((sum, item) => sum + (item.warnings ?? 0), 0) ?? 0;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-wrap items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Search className="h-5 w-5" />
              Google Search Console
            </CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              {status.siteUrl
                ? `Property: ${status.siteUrl}`
                : "Select which Search Console property to use."}
              {status.connectedAt
                ? ` · Connected ${format(new Date(status.connectedAt), "MMM d, yyyy")}`
                : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="h-9 max-w-xs rounded-md border border-input bg-transparent px-3 text-sm"
              value={status.siteUrl ?? ""}
              disabled={loadingSites || savingSite || sites.length === 0}
              onChange={(event) => saveSite(event.target.value)}
            >
              {!status.siteUrl ? <option value="">Select property</option> : null}
              {status.siteUrl && !sites.some((s) => s.siteUrl === status.siteUrl) ? <option value={status.siteUrl} disabled>{status.siteUrl} (access unavailable)</option> : null}
              {sites.map((site) => (
                <option key={site.siteUrl} value={site.siteUrl}>
                  {site.siteUrl}
                </option>
              ))}
            </select>
            <select
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
              value={days}
              onChange={(event) => setDays(Number(event.target.value))}
            >
              <option value={7}>Last 7 days</option>
              <option value={28}>Last 28 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={!status.siteUrl || loadingDashboard}
              onClick={() => loadDashboard(days)}
            >
              <RefreshCw className={`mr-1 h-4 w-4 ${loadingDashboard ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button size="sm" variant="ghost" onClick={disconnect}>
              <Unplug className="mr-1 h-4 w-4" />
              Disconnect
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {dashboardError ? <div role="alert" className="mb-4 space-y-3 rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
            <p className="font-medium">{permissionError ? "Google account needs access to this property" : "Search Console data unavailable"}</p>
            <p className="break-words text-muted-foreground">{dashboardError}</p>
            {permissionError && <><ol className="list-decimal space-y-1 pl-5"><li>Select a property you can access above. A domain property (sc-domain:stormsprinklers.com) includes www and non-www; URL-prefix properties are separate.</li><li>If your property is missing, its owner must grant your Google account access in Search Console → Settings → Users and permissions.</li><li>Reconnect with that same Google account, then select the verified property.</li></ol><a className="text-primary underline" href="https://support.google.com/webmasters/answer/7687615" target="_blank" rel="noreferrer">Google’s permissions instructions</a></>}
            <div className="flex flex-wrap gap-3"><Button size="sm" variant="outline" onClick={() => loadSites()}>Reload properties</Button><Button size="sm" asChild><a href="/api/marketing/search-console">Reconnect Google account</a></Button></div>
          </div> : null}
          {!loadingSites && sites.length === 0 ? <p className="mb-3 text-sm text-muted-foreground">No accessible properties were returned for this account. Grant it access in Google Search Console, then reconnect.</p> : null}
          {!status.siteUrl ? (
            <p className="text-sm text-muted-foreground">
              {loadingSites
                ? "Loading Search Console properties..."
                : "Choose a property above to load search analytics."}
            </p>
          ) : loadingDashboard && !dashboard ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading Search Console data...
            </div>
          ) : overview ? (
            <p className="text-xs text-muted-foreground">
              Data from {overview.startDate} to {overview.endDate}. Search Console reporting is
              typically delayed by a few days.
            </p>
          ) : null}
        </CardContent>
      </Card>

      {overview ? (
        <MarketingMetricGrid
          comingSoon={false}
          columns={3}
          metrics={[
            { label: "Organic clicks", value: formatCount(overview.clicks), hint: "Search Console" },
            {
              label: "Search impressions",
              value: formatCount(overview.impressions),
            },
            {
              label: "Avg. keyword position",
              value: formatPosition(overview.position),
            },
            {
              label: "Search CTR",
              value: formatPercent(overview.ctr),
            },
            {
              label: "Pages with impressions",
              value: formatCount(overview.pagesWithImpressions),
              hint: "In selected date range",
            },
            {
              label: "Google organic actions",
              value:
                websiteConversions != null ? formatCount(websiteConversions) : "—",
              hint: "Website taps, submissions, pricing completions and bookings",
            },
          ].map((metric, index) => ({ ...metric, unit: index === 3 ? "%" : undefined, trend: index === 5 ? conversionTrend : (dashboard?.daily ?? []).map((r) => ({ date: r.date, value: [r.clicks, r.impressions, r.position || null, r.ctr * 100, r.pagesWithImpressions][index] })) }))}
        />
      ) : null}

      {status.siteUrl ? (
        <MarketingSectionCard
          title="Indexable pages Google has not indexed"
          description="Live sitemap URLs that are currently indexable, but Search Console reports as not indexed. Pages with a live noindex directive are intentionally excluded."
          action={
            <Button size="sm" variant="outline" disabled={loadingIndexCoverage} onClick={() => loadIndexCoverage()}>
              <RefreshCw className={`mr-1 h-4 w-4 ${loadingIndexCoverage ? "animate-spin" : ""}`} />
              Check now
            </Button>
          }
        >
          {loadingIndexCoverage && !indexCoverage ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Checking live sitemap pages in Search Console…
            </div>
          ) : indexCoverageError ? (
            <p role="alert" className="text-sm text-destructive">{indexCoverageError}</p>
          ) : indexCoverage ? (
            <div className="space-y-4">
              {loadingIndexCoverage ? <p className="text-sm text-muted-foreground">Checking more sitemap pages…</p> : null}
              {indexCoverageError ? <p role="alert" className="text-sm text-destructive">{indexCoverageError}</p> : null}
              <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
                <Badge variant={indexCoverage.notIndexedPages.length > 0 ? "outline" : "secondary"}>
                  {indexCoverage.notIndexedPages.length} not indexed
                </Badge>
                <Badge variant="secondary">{indexCoverage.checkedCount} indexable pages checked</Badge>
                {indexCoverage.excludedNoindexCount > 0 ? (
                  <Badge variant="secondary">{indexCoverage.excludedNoindexCount} noindex pages excluded</Badge>
                ) : null}
              </div>
              {indexCoverage.notIndexedPages.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {loadingIndexCoverage || indexCoverageError || indexCoverage.inspectionErrorCount > 0
                    ? "No unindexed pages found among the pages inspected so far."
                    : "Every currently indexable sitemap page inspected is listed as indexed by Google."}
                </p>
              ) : (
                <details className="rounded-md border border-border">
                  <summary className="cursor-pointer px-3 py-2 text-sm font-medium hover:bg-muted/50">
                    View {indexCoverage.notIndexedPages.length} page{indexCoverage.notIndexedPages.length === 1 ? "" : "s"} that need attention
                  </summary>
                  <div className="max-h-96 overflow-y-auto border-t border-border">
                    {indexCoverage.notIndexedPages.map((page) => (
                      <div key={page.url} className="border-b border-border px-3 py-3 last:border-b-0">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <a
                              href={page.url}
                              target="_blank"
                              rel="noreferrer"
                              className="break-all text-sm font-medium text-primary hover:underline"
                            >
                              {formatPageUrl(page.url)}
                            </a>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {page.coverageState || "Google has not listed this URL as indexed."}
                              {page.lastCrawlTime ? ` · Last crawled ${format(new Date(page.lastCrawlTime), "MMM d, yyyy")}` : ""}
                            </p>
                          </div>
                          {trustedInspectionLink(page.inspectionResultLink) ? <a
                            href={trustedInspectionLink(page.inspectionResultLink)!}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline"
                          >
                            Inspect in GSC
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                          </a> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              )}
              <p className="text-xs text-muted-foreground">
                Open a page in Search Console to review Google&apos;s full reason and request indexing after fixing an issue.
                {indexCoverage.truncated ? " This check is limited to the first 150 sitemap URLs." : ""}
                {indexCoverage.inspectionErrorCount > 0 ? ` ${indexCoverage.inspectionErrorCount} page inspection${indexCoverage.inspectionErrorCount === 1 ? "" : "s"} could not be completed.` : ""}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Select a Search Console property to check page indexing.</p>
          )}
        </MarketingSectionCard>
      ) : null}

      {dashboard ? (
        <>
          {dashboard.pageTrendLimited && <p className="text-xs text-muted-foreground">Page counts are a lower bound: Google returned the 25,000-row reporting limit.</p>}
          <MarketingSectionCard
            title="Top queries"
            description="Search terms that drove impressions and clicks."
          >
            {dashboard.queries.length === 0 ? (
              <p className="text-sm text-muted-foreground">No query data for this period yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-3 py-2 font-medium">Keyword</th>
                      <th className="px-3 py-2 font-medium">Position</th>
                      <th className="px-3 py-2 font-medium">Impressions</th>
                      <th className="px-3 py-2 font-medium">Clicks</th>
                      <th className="px-3 py-2 font-medium">CTR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dashboard.queries.map((row) => (
                      <tr key={row.query} className="border-b last:border-b-0">
                        <td className="px-3 py-2 font-medium">{row.query}</td>
                        <td className="px-3 py-2">{formatPosition(row.position)}</td>
                        <td className="px-3 py-2">{formatCount(row.impressions)}</td>
                        <td className="px-3 py-2">{formatCount(row.clicks)}</td>
                        <td className="px-3 py-2">{formatPercent(row.ctr)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </MarketingSectionCard>

          <MarketingSectionCard
            title="Top landing pages"
            description="Pages receiving organic search traffic."
          >
            {dashboard.pages.length === 0 ? (
              <p className="text-sm text-muted-foreground">No page data for this period yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-3 py-2 font-medium">Page</th>
                      <th className="px-3 py-2 font-medium">Position</th>
                      <th className="px-3 py-2 font-medium">Impressions</th>
                      <th className="px-3 py-2 font-medium">Clicks</th>
                      <th className="px-3 py-2 font-medium">CTR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dashboard.pages.map((row) => (
                      <tr key={row.page} className="border-b last:border-b-0">
                        <td className="max-w-md px-3 py-2">
                          <a
                            href={row.page}
                            target="_blank"
                            rel="noreferrer"
                            className="font-medium text-primary hover:underline"
                            title={row.page}
                          >
                            {formatPageUrl(row.page)}
                          </a>
                        </td>
                        <td className="px-3 py-2">{formatPosition(row.position)}</td>
                        <td className="px-3 py-2">{formatCount(row.impressions)}</td>
                        <td className="px-3 py-2">{formatCount(row.clicks)}</td>
                        <td className="px-3 py-2">{formatPercent(row.ctr)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </MarketingSectionCard>

          <MarketingSectionCard
            title="Sitemaps"
            description="Submitted sitemaps and processing status from Search Console."
          >
            {dashboard.sitemaps.length === 0 ? (
              <p className="text-sm text-muted-foreground">No sitemaps found for this property.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Badge variant={sitemapErrors > 0 ? "destructive" : "secondary"}>
                    {sitemapErrors} sitemap errors
                  </Badge>
                  <Badge variant={sitemapWarnings > 0 ? "outline" : "secondary"}>
                    {sitemapWarnings} warnings
                  </Badge>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="px-3 py-2 font-medium">Sitemap</th>
                        <th className="px-3 py-2 font-medium">Last submitted</th>
                        <th className="px-3 py-2 font-medium">Last downloaded</th>
                        <th className="px-3 py-2 font-medium">Errors</th>
                        <th className="px-3 py-2 font-medium">Warnings</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dashboard.sitemaps.map((row) => (
                        <tr key={row.path} className="border-b last:border-b-0">
                          <td className="px-3 py-2 font-medium">{row.path}</td>
                          <td className="px-3 py-2">
                            {row.lastSubmitted
                              ? format(new Date(row.lastSubmitted), "MMM d, yyyy")
                              : "—"}
                          </td>
                          <td className="px-3 py-2">
                            {row.lastDownloaded
                              ? format(new Date(row.lastDownloaded), "MMM d, yyyy")
                              : "—"}
                          </td>
                          <td className="px-3 py-2">{row.errors ?? 0}</td>
                          <td className="px-3 py-2">{row.warnings ?? 0}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </MarketingSectionCard>
        </>
      ) : null}
    </div>
  );
}
