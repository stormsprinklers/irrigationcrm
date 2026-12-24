"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { format } from "date-fns";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { CampaignLifecycleActions } from "@/components/marketing/CampaignLifecycleActions";
import { CampaignPerformanceDashboard } from "@/components/marketing/CampaignPerformanceDashboard";
import { CampaignFlowEditor } from "@/components/marketing/CampaignFlowEditor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { CampaignPerformance } from "@/lib/marketing/campaign-performance";
import { campaignRecipientKey } from "@/lib/marketing/stats";
import { toast } from "sonner";
import { formatPhoneDisplay } from "@/lib/inbox/phone";

function groupCampaignRecipients(rows: CampaignDetail["recipients"]) {
  const groups = new Map<
    string,
    {
      key: string;
      email: string | null;
      phone: string | null;
      statuses: string[];
      channels: string[];
      sentAt: string | null;
      openedAt: string | null;
      clickCount: number;
      errors: string[];
    }
  >();

  for (const row of rows) {
    const key = campaignRecipientKey(row) || row.id;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        key,
        email: row.email,
        phone: row.phone,
        statuses: [row.status],
        channels: row.channel ? [row.channel] : [],
        sentAt: row.sentAt,
        openedAt: row.openedAt,
        clickCount: row.clickCount,
        errors: row.error ? [row.error] : [],
      });
      continue;
    }
    if (!existing.email && row.email) existing.email = row.email;
    if (!existing.phone && row.phone) existing.phone = row.phone;
    if (!existing.statuses.includes(row.status)) existing.statuses.push(row.status);
    if (row.channel && !existing.channels.includes(row.channel)) existing.channels.push(row.channel);
    if (row.sentAt && (!existing.sentAt || row.sentAt < existing.sentAt)) existing.sentAt = row.sentAt;
    if (row.openedAt && !existing.openedAt) existing.openedAt = row.openedAt;
    existing.clickCount += row.clickCount;
    if (row.error) existing.errors.push(row.error);
  }

  return [...groups.values()];
}

function flowNodeTypeLabel(type: string) {
  switch (type) {
    case "TRIGGER":
      return "Enrollment trigger";
    case "WAIT":
      return "Wait";
    case "SEND_EMAIL":
      return "Send email";
    case "SEND_SMS":
      return "Send SMS";
    case "ADD_TAG":
      return "Add tag";
    case "BRANCH":
      return "If/Else";
    case "EXIT":
      return "Exit";
    default:
      return type;
  }
}

type CampaignDetail = {
  id: string;
  name: string;
  type: string;
  channel: string;
  status: string;
  subject: string | null;
  bodyText: string;
  bodyHtml: string | null;
  statsJson: {
    sent?: number;
    delivered?: number;
    failed?: number;
    pending?: number;
    opened?: number;
    clicked?: number;
    total?: number;
  } | null;
  list: { name: string } | null;
  steps: Array<{ sortOrder: number; channel: string; subject: string | null; delayDays: number }>;
  flowNodes?: Array<{ id: string; type: string; sortOrder: number; config: Record<string, unknown> }>;
  flowMetrics?: {
    byStatus: {
      active: number;
      completed: number;
      cancelled: number;
      paused: number;
      total: number;
    };
    nodeStats: Array<{
      nodeId: string;
      type: string;
      sortOrder: number;
      counts: Record<string, number>;
    }>;
    peopleByNode?: Record<string, number>;
    enrollments: Array<{
      id: string;
      status: string;
      currentNodeId: string | null;
      nextSendAt: string | null;
      customer: { id: string; name: string; email: string | null };
      lastEvent: { eventType: string; createdAt: string } | null;
    }>;
  } | null;
  enrollments: Array<{
    status: string;
    currentStepIndex: number;
    currentNodeId?: string | null;
    customer?: { name: string; email: string | null };
  }>;
  recipients: Array<{
    id: string;
    customerId?: string | null;
    email: string | null;
    phone: string | null;
    channel?: string | null;
    status: string;
    error: string | null;
    sentAt: string | null;
    deliveredAt: string | null;
    openedAt: string | null;
    clickedAt: string | null;
    clickCount: number;
  }>;
  smsSpend?: { accepted: number; missing: number; segments: number; estimate: string };
  performance?: CampaignPerformance | null;
};

export default function MarketingCampaignDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);

  function load() {
    setLoading(true);
    fetch(`/api/marketing/campaigns/${id}`)
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error ?? "Failed to load campaign");
        setCampaign(data);
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : "Failed to load campaign");
        setCampaign(null);
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function runAction(action: "send" | "activate" | "process") {
    setActing(true);
    try {
      const endpoint =
        action === "activate"
          ? `/api/marketing/campaigns/${id}/activate`
          : action === "process"
            ? `/api/marketing/campaigns/${id}/process`
            : `/api/marketing/campaigns/${id}/send`;
      const res = await fetch(endpoint, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Action failed");
      toast.success(
        data.scheduledFor
          ? `Campaign activated. First messages send ${format(new Date(data.scheduledFor), "MMM d, yyyy 'at' h:mm a")}`
          : data.deferredForQuietHours
          ? "Campaign held until 8:00 AM local time (no sends between 9:00 PM and 8:00 AM)"
          : action === "activate"
            ? data.processed
              ? "Campaign activated and first messages sent"
              : "Campaign activated"
            : action === "process"
              ? data.processed
                ? "Due campaign steps ran"
                : "No due campaign steps right now"
              : "Campaign sent"
      );
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setActing(false);
    }
  }

  if (loading) {
    return (
      <ContentArea>
        <PageHeader breadcrumb={["Marketing", "Campaigns"]} title="Campaign" />
        <p className="text-sm text-muted-foreground">Loading...</p>
      </ContentArea>
    );
  }

  if (!campaign) {
    return (
      <ContentArea>
        <PageHeader breadcrumb={["Marketing", "Campaigns"]} title="Campaign not found" />
        <Button variant="outline" size="sm" asChild>
          <Link href="/marketing/campaigns">Back to campaigns</Link>
        </Button>
      </ContentArea>
    );
  }

  const stats = campaign.statsJson ?? {};
  const delivered = stats.delivered ?? 0;
  const clicked = stats.clicked ?? 0;
  const canSendOrActivate =
    campaign.status !== "COMPLETED" &&
    campaign.status !== "SENDING" &&
    campaign.status !== "CANCELLED" &&
    campaign.status !== "ARCHIVED";

  return (
    <ContentArea>
      <PageHeader
        breadcrumb={["Marketing", "Campaigns", campaign.name]}
        title={campaign.name}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CampaignLifecycleActions
              campaign={campaign}
              variant="buttons"
              onChanged={load}
              onDeleted={() => router.push("/marketing/campaigns")}
            />
            {canSendOrActivate ? (
              campaign.type === "DRIP" ? (
                campaign.status !== "ACTIVE" ? (
                  <Button size="sm" onClick={() => runAction("activate")} disabled={acting}>
                    {acting ? "Activating..." : "Activate campaign"}
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => runAction("process")} disabled={acting}>
                    {acting ? "Sending..." : "Send due messages"}
                  </Button>
                )
              ) : campaign.status === "DRAFT" || campaign.status === "SCHEDULED" ? (
                <Button size="sm" onClick={() => runAction("send")} disabled={acting}>
                  {acting ? "Sending..." : "Send now"}
                </Button>
              ) : null
            ) : null}
          </div>
        }
      />

      {campaign.smsSpend && (campaign.channel === "SMS" || campaign.smsSpend.accepted > 0) && (
        <section className="mb-5 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">Estimated SMS spend</h2>
          <p className="my-1 text-xl font-semibold">{campaign.smsSpend.estimate}</p>
          <p className="text-sm">{campaign.smsSpend.accepted.toLocaleString()} submitted texts · {campaign.smsSpend.segments.toLocaleString()} estimated segments</p>
          <p className="text-xs text-muted-foreground">US outbound SMS with estimated carrier fees. Excludes replies, registration and taxes.
            {campaign.smsSpend.missing > 0 && " Excludes " + campaign.smsSpend.missing + " texts with unavailable content."}</p>
        </section>
      )}

      {campaign.performance ? (
        <CampaignPerformanceDashboard performance={campaign.performance} />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {[
              { label: "Sent", value: stats.sent ?? 0 },
              { label: "Delivered", value: delivered },
              { label: "Clicked", value: clicked },
              { label: "Failed", value: stats.failed ?? 0 },
              { label: "Pending", value: stats.pending ?? 0 },
            ].map((s) => (
              <div key={s.label} className="rounded-lg border border-border bg-white p-4">
                <p className="text-2xl font-semibold">{s.value}</p>
                <p className="text-sm text-muted-foreground">{s.label}</p>
              </div>
            ))}
          </div>

          {delivered > 0 && campaign.channel === "EMAIL" && (
            <div className="mb-6 grid grid-cols-2 gap-4">
              {[
                { label: "Delivery rate", value: `${Math.round((delivered / (stats.total ?? delivered)) * 100)}%` },
                { label: "Click rate", value: `${Math.round((clicked / delivered) * 100)}%` },
              ].map((s) => (
                <div key={s.label} className="rounded-lg border bg-muted/20 p-4">
                  <p className="text-xl font-semibold">{s.value}</p>
                  <p className="text-sm text-muted-foreground">{s.label}</p>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <div className="mb-6 rounded-lg border border-border bg-white p-4">
        <div className="flex flex-wrap gap-3 text-sm">
          <Badge>{campaign.type === "DRIP" ? "Campaign" : "Blast"}</Badge>
          <Badge>{campaign.channel}</Badge>
          <Badge variant="secondary">{campaign.status}</Badge>
          {campaign.list && <span>List: {campaign.list.name}</span>}
          {campaign.type === "DRIP" && (
            <span>
              Enrollments: {(campaign.enrollments ?? []).length} active
            </span>
          )}
        </div>
        {campaign.channel === "EMAIL" && campaign.subject && (
          <p className="mt-2 text-sm">
            <span className="text-muted-foreground">Subject:</span> {campaign.subject}
          </p>
        )}
        {campaign.bodyHtml ? (
          <div className="mt-4 overflow-hidden rounded border">
            <iframe title="Preview" className="h-64 w-full" srcDoc={campaign.bodyHtml} />
          </div>
        ) : (
          <p className="mt-2 whitespace-pre-wrap text-sm">{campaign.bodyText}</p>
        )}
      </div>

      {campaign.type === "DRIP" && campaign.flowMetrics ? (
        <div className="mb-6 space-y-4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            {[
              { label: "Enrolled", value: campaign.flowMetrics.byStatus.total },
              { label: "Active", value: campaign.flowMetrics.byStatus.active },
              { label: "Completed", value: campaign.flowMetrics.byStatus.completed },
              { label: "Cancelled", value: campaign.flowMetrics.byStatus.cancelled },
              { label: "Paused", value: campaign.flowMetrics.byStatus.paused },
            ].map((s) => (
              <div key={s.label} className="rounded-lg border bg-white p-4">
                <p className="text-2xl font-semibold">{s.value}</p>
                <p className="text-sm text-muted-foreground">{s.label}</p>
              </div>
            ))}
          </div>

          {campaign.flowNodes && campaign.flowNodes.length > 0 ? (
            <div className="overflow-hidden rounded-lg border bg-white">
              <div className="border-b px-4 py-3">
                <h3 className="font-medium">Stage funnel</h3>
                <p className="text-xs text-muted-foreground">
                  Blue orbs are people currently on that step (active or paused). Completed
                  contacts show on Exit.
                </p>
              </div>
              <div className="min-h-[36rem]">
                <CampaignFlowEditor
                  nodes={campaign.flowNodes.map((node) => ({
                    id: node.id,
                    type: node.type as "TRIGGER" | "WAIT" | "SEND_EMAIL" | "SEND_SMS" | "ADD_TAG" | "BRANCH" | "EXIT",
                    sortOrder: node.sortOrder,
                    config: node.config,
                  }))}
                  onChange={() => {}}
                  emailsPerDay={0}
                  smsPerDay={0}
                  channel={campaign.channel === "SMS" ? "SMS" : "EMAIL"}
                  audienceFilters={{}}
                  onAudienceChange={() => {}}
                  onSettingsChange={() => {}}
                  readOnly
                  nodeCounts={campaign.flowMetrics.peopleByNode ?? {}}
                />
              </div>
            </div>
          ) : null}

          <div className="rounded-lg border bg-white">
            <div className="border-b px-4 py-3">
              <h3 className="font-medium">Enrollments</h3>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Current stage</TableHead>
                  <TableHead>Next action</TableHead>
                  <TableHead>Last event</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {campaign.flowMetrics.enrollments.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-muted-foreground">
                      No enrollments yet. Activate the campaign to enroll your audience.
                    </TableCell>
                  </TableRow>
                ) : (
                  campaign.flowMetrics.enrollments.map((e) => {
                    const node = campaign.flowNodes?.find((n) => n.id === e.currentNodeId);
                    return (
                      <TableRow key={e.id}>
                        <TableCell>
                          <p className="font-medium">{e.customer.name}</p>
                          <p className="text-xs text-muted-foreground">{e.customer.email}</p>
                        </TableCell>
                        <TableCell>{e.status}</TableCell>
                        <TableCell>
                          {node
                            ? `#${node.sortOrder + 1} ${flowNodeTypeLabel(node.type)}`
                            : e.currentNodeId ?? "—"}
                        </TableCell>
                        <TableCell>
                          {e.nextSendAt
                            ? format(new Date(e.nextSendAt), "MMM d h:mm a")
                            : "—"}
                        </TableCell>
                        <TableCell>
                          {e.lastEvent
                            ? `${e.lastEvent.eventType} · ${format(
                                new Date(e.lastEvent.createdAt),
                                "MMM d h:mm a"
                              )}`
                            : "—"}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </div>
      ) : null}

      {campaign.type === "DRIP" && (campaign.steps?.length ?? 0) > 0 && !(campaign.flowNodes?.length) && (
        <div className="mb-6 rounded-lg border bg-white p-4">
          <h3 className="mb-3 font-medium">Campaign sequence</h3>
          <ol className="space-y-2 text-sm">
            {(campaign.steps ?? []).map((step, i) => (
              <li key={i}>
                Step {i + 1}: {step.channel}
                {step.subject ? ` — ${step.subject}` : ""} (delay {step.delayDays}d)
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="rounded-lg border border-border bg-white">
        <div className="border-b border-border px-4 py-3">
          <h3 className="font-medium">Recipients</h3>
          <p className="text-xs text-muted-foreground">
            One row per person. Email and SMS to the same customer are combined.
          </p>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Contact</TableHead>
              <TableHead>Channel</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Sent</TableHead>
              <TableHead>Clicks</TableHead>
              <TableHead>Error</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(campaign.recipients ?? []).length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-muted-foreground">
                  Recipients appear when the campaign is sent or activated.
                </TableCell>
              </TableRow>
            ) : (
              groupCampaignRecipients(campaign.recipients ?? []).map((r) => (
                <TableRow key={r.key}>
                  <TableCell>
                    {[r.email, r.phone ? formatPhoneDisplay(r.phone) : null]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </TableCell>
                  <TableCell>{r.channels.length > 0 ? r.channels.join(" · ") : "—"}</TableCell>
                  <TableCell>{r.statuses.join(" · ")}</TableCell>
                  <TableCell>
                    {r.sentAt ? format(new Date(r.sentAt), "MMM d h:mm a") : "—"}
                  </TableCell>
                  <TableCell>{r.clickCount > 0 ? r.clickCount : "—"}</TableCell>
                  <TableCell className="text-destructive">{r.errors.join(" · ")}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <div className="mt-4">
        <Button variant="outline" size="sm" asChild>
          <Link href="/marketing/campaigns">Back to campaigns</Link>
        </Button>
      </div>
    </ContentArea>
  );
}
