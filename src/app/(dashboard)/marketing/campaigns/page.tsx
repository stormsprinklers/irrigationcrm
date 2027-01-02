"use client";

import { useRef, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { Plus } from "lucide-react";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { CampaignLifecycleActions } from "@/components/marketing/CampaignLifecycleActions";
import { MarketingMetricGrid } from "@/components/marketing/MarketingMetricGrid";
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
import { toast } from "sonner";

type CampaignRow = {
  id: string;
  name: string;
  type: string;
  channel: string;
  status: string;
  recipientCount: number;
  sentAt: string | null;
  createdAt: string;
  statsJson?: { opened?: number; clicked?: number; delivered?: number } | null;
  delivered?: number;
  opened?: number;
  clicked?: number;
  deliveryRate?: number;
  clickRate?: number;
};

type InsightsData = {
  summary: {
    campaignCount: number;
    activeDrip: number;
    deliveryRate: number;
    clickRate: number;
  };
  campaigns: CampaignRow[];
};

export default function MarketingCampaignsPage() {
  const [data, setData] = useState<InsightsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [includeArchived, setIncludeArchived] = useState(false);

  const current = useRef<AbortController | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setLoading(true);
    setFailed(false);
    const qs = includeArchived ? "?includeArchived=1" : "";
    fetch(`/api/marketing/insights${qs}`, { signal })
      .then(async r => {
        if (!r.ok) throw new Error();
        const response = await r.json();
        if (!Array.isArray(response.campaigns)) throw new Error();
        if (!signal.aborted) setData(response);
      })
      .catch(() => { if (!signal.aborted) setFailed(true); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
  }, [includeArchived]);

  useEffect(() => {
    load();
    return () => current.current?.abort();
  }, [load]);

  if (failed) return <ContentArea><p role="alert">Could not load campaigns. <button className="underline" onClick={load}>Retry</button></p></ContentArea>;
  const summary = data?.summary;
  const campaigns = data?.campaigns ?? [];

  return (
    <ContentArea>
      <PageHeader
        breadcrumb={["Marketing", "Campaigns"]}
        title="Campaigns"

        actions={
          <Button size="sm" asChild>
            <Link href="/marketing/campaigns/new">
              <Plus className="mr-1 h-4 w-4" />
              New campaign
            </Link>
          </Button>
        }
      />

      <MarketingMetricGrid
        className="mb-8"
        columns={4}
        comingSoon={false}
        metrics={[
          { label: "Total campaigns", value: loading ? "—" : summary?.campaignCount ?? 0 },
          { label: "Active campaigns", value: loading ? "—" : summary?.activeDrip ?? 0 },
          { label: "Delivery rate", value: loading ? "—" : `${summary?.deliveryRate ?? 0}%` },
          { label: "Click rate", value: loading ? "—" : `${summary?.clickRate ?? 0}%` },
        ]}
      />

      <div className="rounded-lg border border-border bg-white">
        <div className="flex items-center justify-end border-b px-4 py-2">
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            Show archived
          </label>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Channel</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Recipients</TableHead>
              <TableHead>Delivered</TableHead>
              <TableHead>Click %</TableHead>
              <TableHead>Sent</TableHead>
              <TableHead className="w-12 text-right"> </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={9} className="text-muted-foreground">
                  Loading...
                </TableCell>
              </TableRow>
            ) : campaigns.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="text-muted-foreground">
                  {includeArchived
                    ? "No archived campaigns."
                    : "No campaigns yet. Create your first marketing campaign."}
                </TableCell>
              </TableRow>
            ) : (
              campaigns.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link
                      href={`/marketing/campaigns/${c.id}`}
                      className="font-medium hover:underline"
                    >
                      {c.name}
                    </Link>
                  </TableCell>
                  <TableCell>{c.type === "DRIP" ? "Campaign" : "Blast"}</TableCell>
                  <TableCell>{c.channel}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        c.status === "COMPLETED" || c.status === "ACTIVE"
                          ? "default"
                          : c.status === "ARCHIVED"
                            ? "outline"
                            : "secondary"
                      }
                    >
                      {c.status}
                    </Badge>
                  </TableCell>
                  <TableCell>{c.recipientCount}</TableCell>
                  <TableCell>{c.delivered ?? "—"}</TableCell>
                  <TableCell>{c.clickRate != null ? `${c.clickRate}%` : "—"}</TableCell>
                  <TableCell>
                    {c.sentAt ? format(new Date(c.sentAt), "MMM d, yyyy") : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <CampaignLifecycleActions campaign={c} onChanged={load} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </ContentArea>
  );
}
