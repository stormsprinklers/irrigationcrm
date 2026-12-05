"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useState } from "react";
import { Loader2, Plus, RefreshCw, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import {
  MarketingEmptyTable,
  MarketingMetricGrid,
  MarketingSectionCard,
} from "@/components/marketing/MarketingMetricGrid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatPhoneDisplay } from "@/lib/inbox/phone";
import { formatCallDateTime, formatCallDuration } from "@/lib/voice/call-history";
import { CallRecordingPlayer } from "@/components/voice/CallRecordingPlayer";
import { cn } from "@/lib/utils";
import type {
  AdsCampaignRow,
  AdsDashboard,
  AdsLsaBlock,
} from "@/lib/marketing/ads-dashboard";
import { AdsReportExport } from "@/components/marketing/AdsReportExport";

function formatCount(value: number | null | undefined) {
  if (value == null) return "—";
  return new Intl.NumberFormat("en-US").format(value);
}

function formatCurrency(value: number | null | undefined) {
  if (value == null) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatCurrencyPrecise(value: number | null | undefined) {
  if (value == null) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPercent(value: number | null | undefined) {
  if (value == null) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

function formatRoas(value: number | null | undefined) {
  if (value == null) return "—";
  return `${value.toFixed(2)}x`;
}

function CampaignTable({
  rows,
  message,
  variant,
}: {
  rows: AdsCampaignRow[];
  message: string;
  variant: "google" | "meta";
}) {
  if (rows.length === 0) {
    const columns =
      variant === "google"
        ? ["Campaign", "Status", "Budget", "Spend", "Impressions", "Clicks", "CPC", "Conversions", "CPL", "ROAS"]
        : ["Campaign", "Objective", "Status", "Budget", "Spend", "Impressions", "Clicks", "CPL", "ROAS"];
    return <MarketingEmptyTable columns={columns} message={message} />;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            {variant === "google" ? (
              <>
                <th className="px-3 py-2 font-medium">Campaign</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Budget</th>
                <th className="px-3 py-2 font-medium">Spend</th>
                <th className="px-3 py-2 font-medium">Impressions</th>
                <th className="px-3 py-2 font-medium">Clicks</th>
                <th className="px-3 py-2 font-medium">CPC</th>
                <th className="px-3 py-2 font-medium">Conversions</th>
                <th className="px-3 py-2 font-medium">CPL</th>
                <th className="px-3 py-2 font-medium">ROAS</th>
              </>
            ) : (
              <>
                <th className="px-3 py-2 font-medium">Campaign</th>
                <th className="px-3 py-2 font-medium">Objective</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Budget</th>
                <th className="px-3 py-2 font-medium">Spend</th>
                <th className="px-3 py-2 font-medium">Impressions</th>
                <th className="px-3 py-2 font-medium">Clicks</th>
                <th className="px-3 py-2 font-medium">CPL</th>
                <th className="px-3 py-2 font-medium">ROAS</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.platform}-${row.id}`} className="border-b border-border/60">
              <td className="px-3 py-2 font-medium">{row.name}</td>
              {variant === "meta" ? (
                <td className="px-3 py-2 capitalize text-muted-foreground">
                  {row.objective?.replace(/_/g, " ") ?? "—"}
                </td>
              ) : null}
              <td className="px-3 py-2 capitalize text-muted-foreground">{row.status.toLowerCase()}</td>
              <td className="px-3 py-2">{formatCurrency(row.budget)}</td>
              <td className="px-3 py-2">{formatCurrencyPrecise(row.spend)}</td>
              <td className="px-3 py-2">{formatCount(row.impressions)}</td>
              <td className="px-3 py-2">{formatCount(row.clicks)}</td>
              {variant === "google" ? (
                <>
                  <td className="px-3 py-2">{formatCurrencyPrecise(row.cpc)}</td>
                  <td className="px-3 py-2">{formatCount(row.conversions)}</td>
                  <td className="px-3 py-2">{formatCurrencyPrecise(row.cpl)}</td>
                  <td className="px-3 py-2">{formatRoas(row.roas)}</td>
                </>
              ) : (
                <>
                  <td className="px-3 py-2">
                    {formatCurrencyPrecise(row.cpl)}
                  </td>
                  <td className="px-3 py-2">{formatRoas(row.roas)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LsaCampaignTable({
  rows,
  message,
}: {
  rows: AdsCampaignRow[];
  message: string;
}) {
  if (rows.length === 0) {
    return (
      <MarketingEmptyTable
        columns={["Campaign", "Status", "Budget", "Spend", "Impressions", "Clicks"]}
        message={message}
      />
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="px-3 py-2 font-medium">Campaign</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Budget</th>
            <th className="px-3 py-2 font-medium">Spend</th>
            <th className="px-3 py-2 font-medium">Impressions</th>
            <th className="px-3 py-2 font-medium">Clicks</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`lsa-${row.id}`} className="border-b border-border/60">
              <td className="px-3 py-2 font-medium">{row.name}</td>
              <td className="px-3 py-2 capitalize text-muted-foreground">
                {row.status.toLowerCase()}
              </td>
              <td className="px-3 py-2">{formatCurrency(row.budget)}</td>
              <td className="px-3 py-2">{formatCurrencyPrecise(row.spend)}</td>
              <td className="px-3 py-2">{formatCount(row.impressions)}</td>
              <td className="px-3 py-2">{formatCount(row.clicks)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LsaCategoryTable({ lsa }: { lsa: AdsLsaBlock }) {
  if (lsa.categories.length === 0) {
    return (
      <MarketingEmptyTable
        columns={["Service type", "Leads", "Charged", "Booked"]}
        message="No Local Services leads in this date range."
      />
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="px-3 py-2 font-medium">Service type</th>
            <th className="px-3 py-2 font-medium">Leads</th>
            <th className="px-3 py-2 font-medium">Charged</th>
            <th className="px-3 py-2 font-medium">Booked</th>
          </tr>
        </thead>
        <tbody>
          {lsa.categories.map((row) => (
            <tr key={row.categoryId} className="border-b border-border/60">
              <td className="px-3 py-2 font-medium">{row.label}</td>
              <td className="px-3 py-2">{formatCount(row.leads)}</td>
              <td className="px-3 py-2">{formatCount(row.chargedLeads)}</td>
              <td className="px-3 py-2">{formatCount(row.bookedLeads)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LsaLeadsTable({ lsa }: { lsa: AdsLsaBlock }) {
  const [openLeadId, setOpenLeadId] = useState<string | null>(null);

  if (lsa.recentLeads.length === 0) {
    return (
      <MarketingEmptyTable
        columns={["When", "Type", "Status", "Service", "Contact", "Charged"]}
        message="Lead details appear here once Local Services Ads generate calls, messages, or bookings."
      />
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="px-3 py-2 font-medium">When</th>
            <th className="px-3 py-2 font-medium">Type</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Service</th>
            <th className="px-3 py-2 font-medium">Contact</th>
            <th className="px-3 py-2 font-medium">Charged</th>
          </tr>
        </thead>
        <tbody>
          {lsa.recentLeads.map((lead) => {
            const displayName = lead.customer?.name || lead.consumerName;
            const phoneLabel = lead.phoneNumber ? formatPhoneDisplay(lead.phoneNumber) : null;
            const open = openLeadId === lead.id;
            const canExpand = Boolean(lead.phoneNumber || lead.calls.length);
            return (
              <Fragment key={lead.id}>
                <tr className="border-b border-border/60">
                  <td className="px-3 py-2 text-muted-foreground">
                    {lead.creationDateTime ?? "—"}
                  </td>
                  <td className="px-3 py-2 capitalize">
                    {lead.leadType.replace(/_/g, " ").toLowerCase()}
                  </td>
                  <td className="px-3 py-2 capitalize text-muted-foreground">
                    {lead.leadStatus.replace(/_/g, " ").toLowerCase()}
                  </td>
                  <td className="px-3 py-2">{lead.categoryLabel}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-start gap-1">
                      <div className="min-w-0">
                        {lead.customer ? (
                          <Link
                            href={`/customers/${lead.customer.id}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {lead.customer.name}
                          </Link>
                        ) : displayName ? (
                          <span className="font-medium">{displayName}</span>
                        ) : phoneLabel ? (
                          <span>{phoneLabel}</span>
                        ) : (
                          "—"
                        )}
                        {phoneLabel && (lead.customer || lead.consumerName) ? (
                          <span className="block text-xs text-muted-foreground">{phoneLabel}</span>
                        ) : null}
                      </div>
                      {canExpand ? (
                        <button
                          type="button"
                          className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                          aria-expanded={open}
                          aria-label={open ? "Hide call details" : "Show call details"}
                          onClick={() => setOpenLeadId(open ? null : lead.id)}
                        >
                          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
                        </button>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-2">{lead.leadCharged ? "Yes" : "No"}</td>
                </tr>
                {open ? (
                  <tr className="border-b border-border/60 bg-muted/20">
                    <td colSpan={6} className="px-3 py-3">
                      {!lead.calls.length ? (
                        <p className="text-sm text-muted-foreground">
                          No matching inbound call in the CRM for this number yet.
                        </p>
                      ) : (
                        <ul className="space-y-3">
                          {lead.calls.map((call) => (
                            <li key={call.id} className="space-y-2">
                              <p className="text-xs text-muted-foreground">
                                {formatCallDateTime(call.startedAt)}
                                {call.durationSec != null
                                  ? ` · ${formatCallDuration(call.durationSec)}`
                                  : ""}
                              </p>
                              {call.aiSummary ? (
                                <p className="text-sm whitespace-pre-wrap">{call.aiSummary}</p>
                              ) : (
                                <p className="text-sm text-muted-foreground">No call summary yet.</p>
                              )}
                              {call.hasRecording && call.recordingPlaybackUrl ? (
                                <CallRecordingPlayer
                                  callId={call.id}
                                  playbackUrl={call.recordingPlaybackUrl}
                                />
                              ) : (
                                <p className="text-xs text-muted-foreground">No recording available.</p>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SetupBanner({ platform, setupUrl, message }: { platform: string; setupUrl: string; message: string }) {
  return (
    <p className="mb-4 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
      {message}{" "}
      <Link href={setupUrl} className="text-primary underline">
        Settings → {platform}
      </Link>
    </p>
  );
}

function defaultCustomFrom() {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - 29);
  return date.toISOString().slice(0, 10);
}

function defaultCustomTo() {
  return new Date().toISOString().slice(0, 10);
}

export function AdsPageClient() {
  const [dashboard, setDashboard] = useState<AdsDashboard | null>(null);
  const [rangeQuery, setRangeQuery] = useState("days=30");
  const [customFrom, setCustomFrom] = useState(defaultCustomFrom);
  const [customTo, setCustomTo] = useState(defaultCustomTo);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (query: string) => {
    const res = await fetch(`/api/marketing/ads/dashboard?${query}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Failed to load ads dashboard");
    setDashboard(data as AdsDashboard);
  }, []);

  useEffect(() => {
    load(rangeQuery)
      .catch(() => toast.error("Failed to load ads dashboard"))
      .finally(() => setLoading(false));
  }, [rangeQuery, load]);

  async function refresh() {
    setRefreshing(true);
    try {
      await load(rangeQuery);
    } catch {
      toast.error("Failed to refresh ads data");
    } finally {
      setRefreshing(false);
    }
  }

  function applyCustomRange() {
    if (!customFrom || !customTo) {
      toast.error("Choose start and end dates");
      return;
    }
    if (customFrom > customTo) {
      toast.error("Start date must be on or before end date");
      return;
    }
    setLoading(true);
    setRangeQuery(`from=${customFrom}&to=${customTo}`);
  }

  const rangeLabel = dashboard?.dateRange.label ?? "Last 30 days";
  const isPresetActive = (days: number) => rangeQuery === `days=${days}`;
  const isAllTimeActive = rangeQuery === "preset=all";
  const isCustomActive = rangeQuery.startsWith("from=");

  const totals = dashboard?.totals;
  const anyReady = dashboard?.google.ready || dashboard?.googleLsa.ready || dashboard?.meta.ready;

  return (
    <ContentArea>
      <PageHeader
        breadcrumb={["Marketing", "Ads"]}
        title="Paid ads"
        subtitle="Google PPC, Google LSA, and Meta — spend, leads, and campaign breakdowns."
        actions={
          <div className="flex items-center gap-2">
            <AdsReportExport rangeQuery={rangeQuery} />
            <Button
              size="sm"
              variant="outline"
              disabled={loading || refreshing}
              onClick={() => void refresh()}
            >
              {refreshing ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-1 h-4 w-4" />
              )}
              Refresh
            </Button>
            <Button size="sm" disabled>
              <Plus className="mr-1 h-4 w-4" />
              Create ad
            </Button>
          </div>
        }
      />

      <div className="mb-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {([7, 30, 90] as const).map((range) => (
            <Button
              key={range}
              size="sm"
              variant={isPresetActive(range) ? "default" : "outline"}
              onClick={() => {
                setLoading(true);
                setRangeQuery(`days=${range}`);
              }}
            >
              {range}d
            </Button>
          ))}
          <Button
            size="sm"
            variant={isAllTimeActive ? "default" : "outline"}
            onClick={() => {
              setLoading(true);
              setRangeQuery("preset=all");
            }}
          >
            All time
          </Button>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">From</label>
            <Input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-9 w-[11rem]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">To</label>
            <Input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-9 w-[11rem]"
            />
          </div>
          <Button
            size="sm"
            variant={isCustomActive ? "default" : "outline"}
            onClick={() => applyCustomRange()}
          >
            Apply range
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">
          Showing {rangeLabel}
          {dashboard?.dateRange && !dashboard.dateRange.isAllTime
            ? ` (${dashboard.dateRange.startDate} – ${dashboard.dateRange.endDate})`
            : dashboard?.dateRange?.isAllTime
              ? " (Google: full history; Meta: up to 37 months)"
              : null}
        </p>
      </div>

      {!anyReady && !loading ? (
        <SetupBanner
          platform="Integrations"
          setupUrl="/settings/integrations/google-ads"
          message="Link Google Ads and Meta Ads in Settings to populate this dashboard."
        />
      ) : null}

      {loading && !dashboard ? (
        <div className="mb-8 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading ads metrics...
        </div>
      ) : (
        <>
          <MarketingMetricGrid
            className="mb-8"
            columns={6}
            comingSoon={!anyReady}
            metrics={[
              { label: "Total spend", value: formatCurrency(totals?.spend) },
              { label: "Impressions", value: formatCount(totals?.impressions) },
              { label: "Clicks", value: formatCount(totals?.clicks) },
              { label: "CPC", hint: "Cost per click", value: formatCurrencyPrecise(totals?.cpc) },
              { label: "CPL", hint: "Cost per lead", value: formatCurrencyPrecise(totals?.cpl) },
              { label: "CTR", value: formatPercent(totals?.ctr) },
            ]}
          />

          <MarketingMetricGrid
            className="mb-8"
            columns={4}
            comingSoon={!anyReady}
            metrics={[
              { label: "Conversions", value: formatCount(totals?.conversions) },
              { label: "Conversion rate", value: formatPercent(totals?.conversionRate) },
              { label: "ROAS", hint: "Return on ad spend", value: formatRoas(totals?.roas) },
              { label: "Active campaigns", value: formatCount(totals?.activeCampaigns) },
            ]}
          />
        </>
      )}

      <Tabs defaultValue="google-ppc" className="space-y-6">
        <TabsList>
          <TabsTrigger value="google-ppc">Google PPC</TabsTrigger>
          <TabsTrigger value="google-lsa">Google LSA</TabsTrigger>
          <TabsTrigger value="meta">Meta ads</TabsTrigger>
        </TabsList>

        <TabsContent value="google-ppc">
          {dashboard && !dashboard.google.ready ? (
            <SetupBanner
              platform="Google Ads"
              setupUrl={dashboard.google.setupUrl}
              message={
                dashboard.google.connected
                  ? "Choose a Google Ads customer account in"
                  : "Connect Google Ads in"
              }
            />
          ) : null}
          {dashboard?.google.error ? (
            <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              {dashboard.google.error}
            </p>
          ) : null}
          <MarketingSectionCard
            title="Google Search &amp; Display campaigns"
            description={
              dashboard?.google.accountName
                ? `${dashboard.google.accountName} · ${rangeLabel}`
                : "Search, display, and remarketing campaigns from Google Ads."
            }
            action={
              dashboard?.google.ready ? (
                <Badge variant="secondary">Live</Badge>
              ) : (
                <Badge variant="outline">Not linked</Badge>
              )
            }
          >
            <CampaignTable
              rows={dashboard?.google.campaigns ?? []}
              variant="google"
              message="Connect Google Ads in Settings and select an account to view campaigns."
            />
          </MarketingSectionCard>
        </TabsContent>

        <TabsContent value="google-lsa">
          {dashboard && !dashboard.googleLsa.ready ? (
            <SetupBanner
              platform="Google Ads"
              setupUrl={dashboard.googleLsa.setupUrl}
              message={
                dashboard.googleLsa.connected
                  ? "Choose a Google Ads customer account in"
                  : "Connect Google Ads in"
              }
            />
          ) : null}
          {dashboard?.googleLsa.error ? (
            <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              {dashboard.googleLsa.error}
            </p>
          ) : null}

          {dashboard?.googleLsa.ready ? (
            <MarketingMetricGrid
              className="mb-6"
              columns={5}
              metrics={[
                { label: "LSA spend", value: formatCurrencyPrecise(dashboard.googleLsa.spend) },
                { label: "Google leads", value: formatCount(dashboard.googleLsa.leads) },
                {
                  label: "Charged leads",
                  value: formatCount(dashboard.googleLsa.chargedLeads),
                },
                { label: "Google booked", value: formatCount(dashboard.googleLsa.bookedLeads) },
                {
                  label: "Google CPL",
                  hint: "Cost per charged lead (Google)",
                  value: formatCurrencyPrecise(dashboard.googleLsa.cpl),
                },
              ]}
            />
          ) : null}

          {dashboard?.googleLsa.crm ? (
            <MarketingMetricGrid
              className="mb-6"
              columns={4}
              metrics={[
                {
                  label: "CRM-matched LSA calls",
                  hint: "Inbound calls matched to an LSA lead phone",
                  value: formatCount(dashboard.googleLsa.crm.matchedCalls),
                },
                {
                  label: "CRM booked",
                  hint: "Matched calls that booked an appointment",
                  value: formatCount(dashboard.googleLsa.crm.bookedCalls),
                },
                {
                  label: "CRM booking rate",
                  value: formatPercent(dashboard.googleLsa.crm.bookingRate),
                },
                {
                  label: "CRM booked revenue",
                  hint: "Linked appointment revenue",
                  value: formatCurrencyPrecise(dashboard.googleLsa.crm.revenue),
                },
              ]}
            />
          ) : null}

          <div className="space-y-6">
            <MarketingSectionCard
              title="Local Services campaigns"
              description={
                dashboard?.googleLsa.accountName
                  ? `${dashboard.googleLsa.accountName} · ${rangeLabel}`
                  : "LOCAL_SERVICES channel campaigns from the connected Google Ads account."
              }
              action={
                dashboard?.googleLsa.ready ? (
                  <Badge variant="secondary">Live</Badge>
                ) : (
                  <Badge variant="outline">Not linked</Badge>
                )
              }
            >
              <LsaCampaignTable
                rows={dashboard?.googleLsa.campaigns ?? []}
                message="No Local Services campaigns found for this account and date range."
              />
            </MarketingSectionCard>

            <MarketingSectionCard
              title="Leads by service type"
              description="From Google Ads API local_services_lead for the selected range."
            >
              {dashboard?.googleLsa ? (
                <LsaCategoryTable lsa={dashboard.googleLsa} />
              ) : (
                <MarketingEmptyTable
                  columns={["Service type", "Leads", "Charged", "Booked"]}
                  message="Connect Google Ads to load Local Services lead metrics."
                />
              )}
            </MarketingSectionCard>

            <MarketingSectionCard
              title="Recent LSA leads"
              description="Calls, messages, and bookings attributed to Local Services Ads."
            >
              {dashboard?.googleLsa ? (
                <LsaLeadsTable lsa={dashboard.googleLsa} />
              ) : (
                <MarketingEmptyTable
                  columns={["When", "Type", "Status", "Service", "Contact", "Charged"]}
                  message="Connect Google Ads to load Local Services leads."
                />
              )}
            </MarketingSectionCard>
          </div>
        </TabsContent>

        <TabsContent value="meta">
          {dashboard && !dashboard.meta.ready ? (
            <SetupBanner
              platform="Meta Ads"
              setupUrl={dashboard.meta.setupUrl}
              message={
                dashboard.meta.connected
                  ? "Choose a Meta ad account in"
                  : "Add a Meta ads token and ad account in"
              }
            />
          ) : null}
          {dashboard?.meta.error ? (
            <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              {dashboard.meta.error}
            </p>
          ) : null}
          <MarketingSectionCard
            title="Meta ads (Facebook &amp; Instagram)"
            description={
              dashboard?.meta.accountName
                ? `${dashboard.meta.accountName} · ${rangeLabel}`
                : "Paid social campaigns across Facebook and Instagram placements."
            }
            action={
              dashboard?.meta.ready ? (
                <Badge variant="secondary">Live</Badge>
              ) : (
                <Badge variant="outline">Not linked</Badge>
              )
            }
          >
            <CampaignTable
              rows={dashboard?.meta.campaigns ?? []}
              variant="meta"
              message="Connect Meta Ads in Settings to manage and report on paid social campaigns."
            />
          </MarketingSectionCard>
        </TabsContent>
      </Tabs>
    </ContentArea>
  );
}
