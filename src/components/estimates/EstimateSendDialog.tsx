"use client";

import { useDialogFocus } from "@/components/ui/useDialogFocus";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, Mail, MessageSquare, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { HolidayLightingPlanSection } from "@/components/holiday-lighting/HolidayLightingPlanSection";
import { blobProxyUrl } from "@/lib/blob/urls";
import { formatEstimateLineQtyPrice } from "@/lib/estimates/format-line";
import {
  customerFacingEstimateLines,
  isRedundantHolidayInstallationLine,
} from "@/lib/estimates/customer-facing-lines";
import {
  defaultEstimatePreviewOption,
  estimatePreviewTotals,
} from "@/lib/estimates/preview-option";
import { formatPhoneDisplay } from "@/lib/inbox/phone";

type EstimatePreview = {
  id: string;
  estimateNumber: string | null;
  portalPath: string | null;
  staffPreviewPath: string | null;
  status: string;
  selectedOptionId: string | null;
  total: number;
  subtotal: number;
  discountTotal: number;
  customer: {
    name: string;
    email: string | null;
    phone: string | null;
  };
  property: { name: string; address: string | null } | null;
  options: Array<{
    id: string;
    label: string;
    displayNumber: string;
    subtotal: number;
    discountTotal: number;
    total: number;
  }>;
  lineItems: Array<{
    id: string;
    optionId: string | null;
    name: string;
    description: string | null;
    quantity: number;
    unitPrice: number;
    unit?: string;
    total: number;
  }>;
  attachments: Array<{
    id: string;
    blobUrl: string;
    fileName: string;
    mimeType: string;
  }>;
  discounts?: Array<{
    optionId: string | null;
    label: string | null;
    type: string;
    amount: number;
  }>;
  designExportMetadata?: Record<string, unknown> | null;
};

type Channel = "email" | "sms" | "both";

type Props = {
  open: boolean;
  estimateId: string | null;
  onClose: () => void;
  onSent?: () => void;
};

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

function lightingPreviewUrl(estimate: EstimatePreview | null): string | null {
  if (!estimate) return null;
  const meta = estimate.designExportMetadata;
  const fromMeta =
    typeof meta?.previewImageUrl === "string"
      ? meta.previewImageUrl
      : typeof meta?.sourcePhotoUrl === "string"
        ? meta.sourcePhotoUrl
        : null;
  const attachment = estimate.attachments.find(
    (a) => a.mimeType.startsWith("image/") || /preview|lighting/i.test(a.fileName)
  );
  const raw = fromMeta ?? attachment?.blobUrl ?? null;
  if (!raw) return null;
  return blobProxyUrl(raw) ?? raw;
}

export function EstimateSendDialog({ open, estimateId, onClose, onSent }: Props) {
  const [estimate, setEstimate] = useState<EstimatePreview | null>(null);
  const panel = useDialogFocus(open);
  const [loading, setLoading] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [sending, setSending] = useState(false);
  const [channel, setChannel] = useState<Channel>("email");
  const [activeOptionId, setActiveOptionId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !estimateId) {
      setUnknown(false);
      setEstimate(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/estimates/${estimateId}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? "Failed to load estimate");
        if (cancelled) return;
        setEstimate(data as EstimatePreview);
        setActiveOptionId(
          defaultEstimatePreviewOption(data.options ?? [], data.selectedOptionId)?.id ?? null
        );
        const hasEmail = Boolean(data.customer?.email);
        const hasPhone = Boolean(data.customer?.phone);
        setChannel(hasEmail && hasPhone ? "both" : hasEmail ? "email" : hasPhone ? "sms" : "email");
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(err instanceof Error ? err.message : "Failed to load estimate");
          onClose();
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, estimateId, onClose]);

  const activeOption = useMemo(() => {
    if (!estimate) return null;
    return estimate.options.find((o) => o.id === activeOptionId) ?? estimate.options[0] ?? null;
  }, [estimate, activeOptionId]);

  const lines = useMemo(() => {
    if (!estimate) return [];
    const optionLines = !activeOption
      ? estimate.lineItems
      : estimate.lineItems.filter(
          (item) => !item.optionId || item.optionId === activeOption.id
        );
    const customerLines = customerFacingEstimateLines(optionLines);
    return estimate.designExportMetadata?.source === "holiday-lighting-quote"
      ? customerLines.filter((item) => !isRedundantHolidayInstallationLine(item))
      : customerLines;
  }, [estimate, activeOption]);

  const activeDiscounts = useMemo(() => {
    if (!estimate) return [];
    return (estimate.discounts ?? []).filter(
      (discount) => !discount.optionId || discount.optionId === activeOption?.id
    );
  }, [estimate, activeOption]);

  const previewImage = lightingPreviewUrl(estimate);
  const activeTotals = estimate
    ? estimatePreviewTotals(estimate, activeOption)
    : { subtotal: 0, discountTotal: 0, total: 0 };

  async function send() {
    if (!estimateId || !estimate || sending || unknown) return;
    if (channel === "email" && !estimate.customer.email) {
      toast.error("Customer has no email address");
      return;
    }
    if (channel === "sms" && !estimate.customer.phone) {
      toast.error("Customer has no phone number");
      return;
    }
    if (channel === "both" && (!estimate.customer.email || !estimate.customer.phone)) {
      toast.error("Customer needs both an email address and phone number");
      return;
    }
    setSending(true);
    try {
      const res = await fetch(`/api/estimates/${estimateId}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status >= 500) throw new Error();
      if (!res.ok) {
        const reason = Array.isArray(data.skipped) ? data.skipped[0] : null;
        toast.error(reason || data.error || "Failed to send estimate");
        return;
      }
      toast.success(channel === "email" ? "Estimate emailed" : channel === "sms" ? "Estimate texted" : "Estimate emailed and texted");
      onSent?.();
      onClose();
    } catch {
      setUnknown(true);
      panel.current?.focus();
      toast.error("Delivery unconfirmed. Check the estimate history before resending.");
    } finally {
      setSending(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        ref={panel}
        tabIndex={-1}
        onKeyDown={event => {
          if (event.key === "Escape" && !event.defaultPrevented && !sending) {
            event.stopPropagation();
            onClose();
          }
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="estimate-send-title"
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-border bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2 id="estimate-send-title" className="text-base font-semibold">
              Preview &amp; send estimate
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Review what the customer will see, then send by email, text, or both.
            </p>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={sending}>
            Close
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading || !estimate ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading estimate preview…
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-lg border border-border bg-[#faf9f7] p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 pb-4">
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Estimate</p>
                    <p className="text-lg font-semibold">
                      {activeOption?.displayNumber ?? estimate.estimateNumber ?? "Draft"}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">For {estimate.customer.name}</p>
                    {estimate.property?.address || estimate.property?.name ? (
                      <p className="text-sm text-muted-foreground">
                        {estimate.property.address || estimate.property.name}
                      </p>
                    ) : null}
                  </div>
                  <div className="text-right">
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Total</p>
                    <p className="text-xl font-semibold">
                      {money(activeTotals.total)}
                    </p>
                  </div>
                </div>

                {estimate.options.length > 1 ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {estimate.options.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={
                          opt.id === activeOption?.id
                            ? "rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                            : "rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium"
                        }
                        onClick={() => setActiveOptionId(opt.id)}
                      >
                        {opt.label} · {money(opt.total)}
                      </button>
                    ))}
                  </div>
                ) : null}

                {previewImage &&
                estimate.designExportMetadata?.source !== "holiday-lighting-quote" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewImage}
                    alt="Lighting preview"
                    className="mt-4 max-h-64 w-full rounded-md border border-border object-cover"
                  />
                ) : null}

                {estimate.designExportMetadata?.source === "holiday-lighting-quote" ? (
                  <div className="mt-4">
                    <HolidayLightingPlanSection
                      designExportMetadata={estimate.designExportMetadata}
                      mode="customer"
                    />
                  </div>
                ) : null}

                <ul className="mt-4 divide-y divide-border/70 text-sm">
                  {lines.map((line) => (
                    <li key={line.id} className="flex items-start justify-between gap-3 py-2">
                      <div>
                        <p className="font-medium">{line.name}</p>
                        {line.description ? (
                          <p className="text-xs text-muted-foreground">{line.description}</p>
                        ) : null}
                        <p className="text-xs text-muted-foreground">
                          {formatEstimateLineQtyPrice(line)}
                        </p>
                      </div>
                      <p className="shrink-0 font-medium">{money(line.total)}</p>
                    </li>
                  ))}
                </ul>

                <div className="mt-4 space-y-1 border-t border-border/70 pt-3 text-sm">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Subtotal</span>
                    <span>{money(activeTotals.subtotal)}</span>
                  </div>
                  {activeTotals.discountTotal > 0 ? (
                    <div className="flex justify-between text-muted-foreground">
                      <span>
                        {activeDiscounts.length === 1
                          ? activeDiscounts[0]?.label || "Discount"
                          : "Discounts"}
                      </span>
                      <span>-{money(activeTotals.discountTotal)}</span>
                    </div>
                  ) : null}
                  <div className="flex justify-between text-base font-semibold">
                    <span>Total</span>
                    <span>{money(activeTotals.total)}</span>
                  </div>
                </div>
              </div>

              {estimate.staffPreviewPath ? (
                <p className="text-xs text-muted-foreground">
                  Customer link opens a branded approval page (not a PDF attachment).{" "}
                  <Link
                    href={estimate.staffPreviewPath}
                    target="_blank"
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    Open full customer view
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </p>
              ) : null}
            </div>
          )}
        </div>

        <div className="space-y-3 border-t border-border px-5 py-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Send via
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                type="button"
                variant={channel === "email" ? "default" : "outline"}
                size="sm"
                disabled={!estimate?.customer.email || sending}
                onClick={() => setChannel("email")}
              >
                <Mail className="h-4 w-4" />
                Email
                {estimate?.customer.email ? (
                  <span className="ml-1 font-normal opacity-80">{estimate.customer.email}</span>
                ) : (
                  <span className="ml-1 font-normal opacity-70">No email on file</span>
                )}
              </Button>
              <Button
                type="button"
                variant={channel === "both" ? "default" : "outline"}
                size="sm"
                disabled={!estimate?.customer.email || !estimate?.customer.phone || sending}
                onClick={() => setChannel("both")}
              >
                <Send className="h-4 w-4" />
                Text + email
              </Button>
              <Button
                type="button"
                variant={channel === "sms" ? "default" : "outline"}
                size="sm"
                disabled={!estimate?.customer.phone || sending}
                onClick={() => setChannel("sms")}
              >
                <MessageSquare className="h-4 w-4" />
                Text
                {estimate?.customer.phone ? (
                  <span className="ml-1 font-normal opacity-80">
                    {formatPhoneDisplay(estimate.customer.phone)}
                  </span>
                ) : (
                  <span className="ml-1 font-normal opacity-70">No phone on file</span>
                )}
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={sending} onClick={onClose}>
              Not now
            </Button>
            {estimateId ? (
              <Button type="button" variant="outline" asChild>
                <Link href={`/estimates/${estimateId}`}>Open estimate</Link>
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={
                unknown || sending ||
                loading ||
                !estimate ||
                (channel === "email"
                  ? !estimate.customer.email
                  : channel === "sms"
                    ? !estimate.customer.phone
                    : !estimate.customer.email || !estimate.customer.phone)
              }
              onClick={() => void send()}
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {channel === "email" ? "Send email" : channel === "sms" ? "Send text" : "Send text + email"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
