"use client";

import { useCallback, useEffect, useState } from "react";

import { BarChart3, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LiveVisitors } from "./LiveVisitors";
import { MetricTrend } from "./MetricTrend";
import {
  MarketingMetricGrid,
  MarketingSectionCard,
} from "@/components/marketing/MarketingMetricGrid";

type RankedRow = { label: string; count: number };

type WebsiteAnalyticsReport = {
  unmatchedClicks: { phone: number; sms: number };
  totalVisitors: number;
  daily: (Omit<WebsiteAnalyticsReport, "daily" | "from" | "to" | "days"> & { date: string })[];
  totalEvents: number;
  totalPageViews: number;
  totalSessions: number;
  homepage: {
    scroll50: number;
    scroll90: number;
    avgDwellSeconds: number | null;
    dwellSamples: number;
  };
  conversions: {
    phoneClicks: number;
    smsClicks: number;
    formSubmits: number;
    bookingCompleted: number;
    organicConversions: number;
    total: number;
  };
  topPages: RankedRow[];
  landingPagePerformance?: { path: string; visits: number; calls: number; texts: number; forms: number; bookings: number }[];
  topLandingPages: RankedRow[];
  topUtmSources: RankedRow[];
  topUtmCampaigns: RankedRow[];
  topSourceBuckets: RankedRow[];
  agentBookings?: { source:string; prepared:number; bookings:number; conversion:number|null; matched:number; paidCents:number }[];
  assistants: { source: string; visits: number; careers: number; serviceVisits: number; actions: number; bookings: number }[];
  aiLandingPages: RankedRow[];
  from: string;
  to: string;
  days: number;
};

function formatCount(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}

function formatDuration(seconds: number | null) {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function formatBucket(label: string) {
  if (label === "chatgpt") return "ChatGPT";
  if (label === "gemini") return "Gemini";
  if (label === "gbp") return "Google Business Profile / Maps";
  return label.replace(/_/g, " ");
}

function RankedTable({ rows, emptyLabel }: { rows: RankedRow[]; emptyLabel: string }) {
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyLabel}</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="px-3 py-2 font-medium">Label</th>
            <th className="px-3 py-2 font-medium">Count</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-b last:border-b-0">
              <td className="max-w-md px-3 py-2 font-medium">{row.label}</td>
              <td className="min-w-24 px-3 py-2">{formatCount(row.count)}<div className="mt-1 h-1.5 rounded bg-muted"><div className="h-full rounded bg-primary" style={{ width: `${row.count / Math.max(1, ...rows.map((r) => r.count)) * 100}%` }} /></div></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function WebsiteAnalyticsPanel() {
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<WebsiteAnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const loadReport = useCallback(async (rangeDays: number, silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      setError("");
      const res = await fetch(`/api/marketing/website-analytics/dashboard?days=${rangeDays}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load website analytics");
      setReport(data as WebsiteAnalyticsReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Website analytics unavailable");
      toast.error(err instanceof Error ? err.message : "Failed to load website analytics");
      setReport(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(days);
  }, [days, loadReport]);

  if (loading && !report) {
    return <p className="text-sm text-muted-foreground">Loading website analytics...</p>;
  }

  return (
    <div className="min-w-0 space-y-6">
      <LiveVisitors />
      <Card>
        <CardHeader className="flex flex-wrap items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-5 w-5" />
              Website analytics
            </CardTitle>

            {report ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {report.from.slice(0, 10)} – {report.to.slice(0, 10)} UTC
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
            <Button size="sm" variant="outline" disabled={refreshing} onClick={() => loadReport(days, true)}>
              <RefreshCw className={`mr-1 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : !report ? (
            <details className="my-2 text-sm"><summary className="cursor-pointer">No website data. Check tracking setup</summary>
            <p className="text-sm text-muted-foreground">
              No website events yet. Ensure{" "}
              <code className="text-xs">CRM_INTEGRATION_URL</code> and{" "}
              <code className="text-xs">CRM_INTEGRATION_KEY</code> are set on the website, then
              visit the site to generate data.
            </p>
            </details>
          ) : report.totalEvents === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">No events recorded in this period.</p>
          ) : null}
        </CardContent>
      </Card>

      {report && report.totalEvents > 0 ? (
        <>
          <MarketingSectionCard title="Visitors over time" description={`${formatCount(report.totalVisitors)} unique browsers in this period · first-party website tracking`}>
            <MetricTrend large label="Daily visitors" unit="browsers" points={report.daily.map((r) => ({ date: r.date, value: r.totalVisitors }))} />
            <details className="my-2 text-sm"><summary className="cursor-pointer">How visitors are counted</summary>
            <p className="mt-3 text-xs text-muted-foreground">Each browser counts once per day and once in the period total. Returning browsers may appear on multiple days. Dates use UTC.</p>
            </details>
          </MarketingSectionCard>
          <MarketingMetricGrid
            comingSoon={false}
            columns={3}
            metrics={[
              { label: "Page views", value: formatCount(report.totalPageViews) },
              { label: "Visits", value: formatCount(report.totalSessions), hint: "New visit after 30 minutes of inactivity" },
              {
                label: "Phone clicks",
                value: formatCount(report.conversions.phoneClicks),
              },
              {
                label: "SMS clicks",
                value: formatCount(report.conversions.smsClicks),
              },
              {
                label: "Form submits",
                value: formatCount(report.conversions.formSubmits),
              },
              {
                label: "Bookings completed",
                value: formatCount(report.conversions.bookingCompleted),
              },
              {
                label: "Google organic actions",
                value: formatCount(report.conversions.organicConversions),
                hint: "Phone and SMS taps, forms, pricing completions and bookings",
              },
            ].map((metric, index) => ({ ...metric, trend: report.daily.map((r) => ({ date: r.date, value: [r.totalPageViews, r.totalSessions, r.conversions.phoneClicks, r.conversions.smsClicks, r.conversions.formSubmits, r.conversions.bookingCompleted, r.conversions.organicConversions][index] })) }))}
          />

          <MarketingSectionCard
            title="Homepage engagement"
            description="Scroll depth and average dwell time on the home page."
          >
            <MarketingMetricGrid
              comingSoon={false}
              columns={3}
              metrics={[
                {
                  label: "50% scroll depth",
                  value: formatCount(report.homepage.scroll50),
                },
                {
                  label: "90% scroll depth",
                  value: formatCount(report.homepage.scroll90),
                },
                {
                  label: "Avg. dwell time",
                  value: formatDuration(report.homepage.avgDwellSeconds),
                  hint:
                    report.homepage.dwellSamples > 0
                      ? `${formatCount(report.homepage.dwellSamples)} homepage visits measured`
                      : "No measured homepage visits yet",
                },
              ].map((metric, index) => ({ ...metric, unit: index === 2 ? "seconds" : "events", trend: report.daily.map((r) => ({ date: r.date, value: [r.homepage.scroll50, r.homepage.scroll90, r.homepage.avgDwellSeconds][index] })) }))}
            />
          </MarketingSectionCard>

          {!!report.landingPagePerformance?.length && (
            <MarketingSectionCard title="Actions by landing page" description="Each action counts toward the page where the visit began. Calls and texts count button clicks.">
              <div className="max-h-96 overflow-auto">
                <table className="w-full text-right text-sm tabular-nums">
                  <thead><tr>{["Landing page", "Visits", "Call clicks", "Text clicks", "Forms", "Bookings"].map(label =>
                    <th key={label} scope="col" className="whitespace-nowrap px-3 py-2 first:text-left">{label}</th>)}</tr></thead>
                  <tbody>{report.landingPagePerformance.map(row => (
                    <tr key={row.path} className="border-t">
                      <th scope="row" className="px-3 py-2 text-left font-normal">{row.path}</th>
                      {[row.visits, row.calls, row.texts, row.forms, row.bookings].map((value, index) =>
                        <td key={index} className="px-3 py-2">{value}</td>)}
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </MarketingSectionCard>
          )}
          <div className="grid gap-6 lg:grid-cols-2">
            <MarketingSectionCard
              title="Top pages"
              description="Most viewed pages on the website."
            >
              <RankedTable rows={report.topPages} emptyLabel="No page views yet." />
            </MarketingSectionCard>

            <MarketingSectionCard
              title="Top landing pages"
              description="First page of each visit, including returning browsers."
            >
              <RankedTable rows={report.topLandingPages} emptyLabel="No landing page data yet." />
            </MarketingSectionCard>

            <MarketingSectionCard title="UTM sources" description="Visits by landing page source tag.">
              <RankedTable rows={report.topUtmSources} emptyLabel="No UTM source data yet." />
            </MarketingSectionCard>

            <MarketingSectionCard
              title="UTM campaigns"
              description="Visits by landing page campaign tag."
            >
              <RankedTable rows={report.topUtmCampaigns} emptyLabel="No UTM campaign data yet." />
            </MarketingSectionCard>
          </div>

          <details className="my-2 text-sm"><summary className="cursor-pointer">Unmatched clicks</summary>
          <p className="text-xs text-muted-foreground">
            Excluded from actions because no active page visit could be matched: {formatCount(report.unmatchedClicks.phone)} phone and {formatCount(report.unmatchedClicks.sms)} SMS requests.
            These may include automated traffic or visitors with tracking blocked.
          </p>
          </details>
          {!!report.agentBookings?.length && (
            <MarketingSectionCard title="Assistant booking links" description="Assistant names are self-reported. Conversion measures links prepared in this period that resulted in confirmed bookings during the same period.">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr>{["Assistant","Links prepared","Bookings","Conversion","Matched visits","Paid invoices"].map(h=>
                    <th key={h} className="px-3 py-2 text-left">{h}</th>)}</tr></thead>
                  <tbody>{report.agentBookings.map(r=><tr key={r.source} className="border-t">
                    <th scope="row" className="px-3 py-2 text-left capitalize">{r.source}</th>
                    <td className="px-3 py-2">{r.prepared}</td><td className="px-3 py-2">{r.bookings}</td>
                    <td className="px-3 py-2">{r.conversion===null?"—":r.conversion.toFixed(1)+"%"}</td>
                    <td className="px-3 py-2">{r.matched} / {r.bookings}</td>
                    <td className="px-3 py-2">{r.matched ? (r.paidCents/100).toLocaleString("en-US",{style:"currency",currency:"USD"}) : "—"}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              <details className="my-2 text-sm"><summary className="cursor-pointer">How bookings and revenue are counted</summary>
              <p className="text-xs text-muted-foreground">Bookings count unique visits confirmed in this period. Revenue includes fully paid invoices linked to those jobs in Radar. </p>
              </details>
            </MarketingSectionCard>
          )}
          <MarketingSectionCard title="AI referrals" description="Visits identified by referral or campaign data. Mentions without a click and visits without a recognizable source are not measurable here.">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-muted-foreground">
                  {["Source", "Visits", "Service or city entries", "Career entries", "Actions", "Bookings"].map(label =>
                    <th key={label} className="px-3 py-2 font-medium">{label}</th>)}
                </tr></thead>
                <tbody>{report.assistants.map(row => (
                  <tr key={row.source} className="border-b">
                    <th className="px-3 py-2 text-left">{formatBucket(row.source)}</th>
                    {[row.visits, row.serviceVisits, row.careers, row.actions, row.bookings].map((value, index) =>
                      <td key={index} className="px-3 py-2">{formatCount(value)}</td>)}
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">A tap does not confirm a call. Historical referrals may be incomplete.</p>
            <h3 className="mb-2 font-medium">Top landing pages from AI referrals</h3>
            <RankedTable rows={report.aiLandingPages} emptyLabel="No attributed AI visits in this period." />
          </MarketingSectionCard>

          {report.topSourceBuckets.length > 0 ? (
            <MarketingSectionCard
              title="Traffic sources"
              description="One source per visit. Earlier records may retain the original browser source."
            >
              <RankedTable
                rows={report.topSourceBuckets.map((row) => ({
                  ...row,
                  label: formatBucket(row.label),
                }))}
                emptyLabel="No source data yet."
              />
            </MarketingSectionCard>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
