"use client";
import { useCompanyBrand } from "@/components/layout/CompanyBrandProvider";
import { zonedDateInputValue } from "@/lib/datetime/zoned";
import {annualPrice,computePeriodAmount} from "@/lib/maintenance-plans/billing";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { BILLING_FREQUENCY_LABELS, formatCurrency } from "@/lib/maintenance-plans/format";
import type { CustomerPropertyDTO } from "@/lib/customers/types";
import type { MaintenancePlanTemplateDTO } from "@/lib/maintenance-plans/types";
import type { BillingFrequency } from "@prisma/client";

type Props = {
  customerId: string;
  properties: CustomerPropertyDTO[];
  open: boolean;
  onClose: () => void;
  onEnrolled: () => void;
};

export function EnrollPlanModal({ customerId, properties, open, onClose, onEnrolled }: Props) {
  const { brand } = useCompanyBrand();
  const [mounted, setMounted] = useState(false);
  const [templates, setTemplates] = useState<MaintenancePlanTemplateDTO[]>([]);
  const [propertyId, setPropertyId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [zoneCount,setZones]=useState(8);
  const [billingFrequency, setBillingFrequency] = useState<BillingFrequency>("ANNUAL");
  const [startDate, setStartDate] = useState(zonedDateInputValue(new Date(), brand.timezone));
  const [autoRenew, setAutoRenew] = useState(true);
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const selectedTemplate = templates.find((t) => t.id === templateId);

  const loadTemplates = useCallback(async () => {
    const res = await fetch("/api/maintenance-plans/templates");
    if (!res.ok) {
      throw new Error("Failed to load templates");
    }
    const data = await res.json();
    setTemplates((data.templates ?? []).filter((t: MaintenancePlanTemplateDTO) => t.active));
  }, []);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;

    setTemplateId("");
    setSelectedAddonIds([]);
    setStartDate(zonedDateInputValue(new Date(), brand.timezone));
    setPropertyId(properties.find((p) => p.isPrimary)?.id ?? properties[0]?.id ?? "");

    loadTemplates().catch(() => toast.error("Failed to load plan templates"));
  }, [open, properties, loadTemplates, brand.timezone]);

  useEffect(() => {
    if (selectedTemplate) {
      setBillingFrequency(selectedTemplate.allowedBillingFrequencies.includes("MONTHLY")?"MONTHLY":selectedTemplate.allowedBillingFrequencies[0] ?? "ANNUAL");
      setAutoRenew(selectedTemplate.autoRenewDefault);
      setSelectedAddonIds([]);
    }
  }, [selectedTemplate]);

  function toggleAddon(id: string) {
    setSelectedAddonIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!propertyId || !templateId) {
      toast.error("Select a property and template");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/maintenance-plans/enrollments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId,
          propertyId,
          templateId,zoneCount,
          billingFrequency,
          startDate,
          autoRenew,
          selectedAddonIds,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "CARD_REQUIRED" && data.setupUrl) {
          toast.message("Card on file required", {
            description: "Add a card to continue enrollment. We'll open Stripe checkout.",
          });
          window.open(data.setupUrl as string, "_blank", "noopener,noreferrer");
          return;
        }
        toast.error(data.error ?? "Failed to enroll customer");
        return;
      }
      toast.success("Enrollment created");
      onEnrolled();
      onClose();
      window.location.href = `/maintenance-plans/enrollments/${data.id}`;
    } catch {
      toast.error("Failed to enroll customer");
    } finally {
      setSubmitting(false);
    }
  }

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-lg border bg-background p-6 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-4 text-lg font-semibold">Enroll in maintenance plan</h2>
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium">Property</label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              required
            >
              <option value="">Select property</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">Plan option</label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
              value={templateId}
              onChange={(e) => {setTemplateId(e.target.value);setZones(templates.find(t=>t.id===e.target.value)?.includedZones||1)}}
              required
            >
              <option value="">Select option</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — {formatCurrency(t.basePrice)}/yr
                </option>
              ))}
            </select>
            {templates.length === 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                No active plan options. Create one under Maintenance Plans first.
              </p>
            )}
          </div>

          {selectedTemplate && (
            <>
              <div>
                <label>Property zones<input required type="number" className="mb-3 block w-full rounded border p-2" min="1" value={zoneCount} onChange={e=>setZones(Number(e.target.value))}/></label>
                <label className="mb-1 block text-sm font-medium">Billing frequency</label>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                  value={billingFrequency}
                  onChange={(e) => setBillingFrequency(e.target.value as BillingFrequency)}
                >
                  {selectedTemplate.allowedBillingFrequencies.map((freq) => (
                    <option key={freq} value={freq}>
                      {BILLING_FREQUENCY_LABELS[freq]} · {formatCurrency(computePeriodAmount(annualPrice(selectedTemplate,zoneCount)+selectedTemplate.addons.filter(x=>selectedAddonIds.includes(x.id)).reduce((s,x)=>s+x.price,0),freq,selectedTemplate.durationYears))}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">Start date</label>
                <Input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  required
                />
              </div>

              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={autoRenew} onCheckedChange={(c) => setAutoRenew(Boolean(c))} />
                Auto-renew
              </label>

              {selectedTemplate.addons.length > 0 && (
                <div>
                  <label className="mb-2 block text-sm font-medium">Add-ons</label>
                  <div className="space-y-2">
                    {selectedTemplate.addons
                      .filter((a) => a.active)
                      .map((addon) => (
                        <label key={addon.id} className="flex items-center gap-2 text-sm">
                          <Checkbox
                            checked={selectedAddonIds.includes(addon.id)}
                            onCheckedChange={() => toggleAddon(addon.id)}
                          />
                          {addon.name} (+{formatCurrency(addon.price)})
                        </label>
                      ))}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="rounded-md border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            A card on file is required. If this customer doesn&apos;t have one, enrollment will open
            Stripe card setup first.
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || templates.length === 0}>
              {submitting ? "Enrolling..." : "Enroll"}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
