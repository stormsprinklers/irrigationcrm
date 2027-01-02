"use client";
import { useDialogFocus } from "@/components/ui/useDialogFocus";
import { useCompanyBrand } from "@/components/layout/CompanyBrandProvider";
import { isHolidayLightingCompany } from "@/lib/company/industry";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CustomerDTO, CustomerPropertyDTO } from "@/lib/customers/types";
import { draftWindow } from "@/lib/schedule/draft-window";
import { zonedWallTimeInputToUtc } from "@/lib/datetime/zoned";

const selectClassName =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function defaultVisitTimes(timeZone: string) {
  return { date: draftWindow(timeZone).date, startTime: "09:00", endTime: "11:00" };
}

type Props = {
  open: boolean;
  onClose: () => void;
  customer: CustomerDTO;
  properties: CustomerPropertyDTO[];
};

export function CreateCustomerVisitModal({ open, onClose, customer, properties }: Props) {
  const [saving, setSaving] = useState(false);
  const panel = useDialogFocus(open);
  useEffect(() => {
    if (!open || saving) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open, saving, onClose]);
  const { brand } = useCompanyBrand();
  const holiday = isHolidayLightingCompany(brand);
  const router = useRouter();
  const defaults = defaultVisitTimes(brand.timezone);
  const [filterOptions, setFilterOptions] = useState<{
    serviceAreas: { id: string; name: string }[];
    employees: { id: string; name: string }[];
  }>({ serviceAreas: [], employees: [] });
  const primaryProperty = properties.find((p) => p.isPrimary) ?? properties[0];
  const [form, setForm] = useState({
    title: "",
    division: "SERVICE" as "SERVICE" | "INSTALL" | "HOLIDAY_LIGHTS",
    date: defaults.date,
    startTime: defaults.startTime,
    endTime: defaults.endTime,
    serviceAreaId: "",
    assignedUserId: "",
    propertyId: primaryProperty?.id ?? "",
    zip: primaryProperty?.zip ?? customer.zip ?? "",
    isCallback: false,
    notifyCustomer: false,
  });

  useEffect(() => {
    if (!open) return;
    setForm(f => ({
      ...f,
      notifyCustomer: false,
      ...(holiday ? { title: f.title || "Holiday lighting appointment", division: "HOLIDAY_LIGHTS" as const } : {}),
    }));
  }, [open, holiday]);

  useEffect(() => {
    if (!open) return;
    fetch("/api/schedule/filters")
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then((data) => {
        setFilterOptions({
          serviceAreas: data.serviceAreas ?? [],
          employees: data.employees ?? [],
        });
        if (data.serviceAreas?.[0]?.id) {
          setForm((f) => ({ ...f, serviceAreaId: f.serviceAreaId || data.serviceAreas[0].id }));
        }
      })
      .catch(() => toast.error("Failed to load schedule options"));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prop = properties.find((p) => p.isPrimary) ?? properties[0];
    if (prop) {
      setForm((f) => ({
        ...f,
        propertyId: prop.id,
        zip: prop.zip ?? customer.zip ?? f.zip,
      }));
    }
  }, [open, properties, customer.zip]);

  if (!open) return null;

  if (customer.doNotService) {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
        <button type="button" className="absolute inset-0 bg-black/40" aria-label="Close" disabled={saving} onClick={onClose} />
        <div ref={panel} role="dialog" aria-modal="true" aria-label="Schedule visit" className="relative z-10 max-h-[90dvh] overflow-y-auto w-full max-w-md rounded-lg border bg-background p-6 shadow-lg">
          <h2 className="text-lg font-semibold text-destructive">Do not service</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {customer.name} is marked DO NOT SERVICE. Appointments cannot be booked until that flag
            is cleared by a manager.
          </p>
          <Button type="button" className="mt-4" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!form.title.trim()) {
      toast.error("Title is required");
      return;
    }
    if (!form.serviceAreaId && !form.zip.trim()) {
      toast.error("Select a service area or enter a zip code");
      return;
    }

    const startAt = zonedWallTimeInputToUtc(`${form.date}T${form.startTime}`, brand.timezone);
    const endAt = zonedWallTimeInputToUtc(`${form.date}T${form.endTime}`, brand.timezone);
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
      toast.error("Enter a valid date and time");
      return;
    }
    if (endAt <= startAt) {
      toast.error("End time must be after start time");
      return;
    }

    if (!form.assignedUserId) {
      toast.error("Assign a technician before scheduling this visit");
      return;
    }

    const property = properties.find((p) => p.id === form.propertyId);

    setSaving(true);
    try {
      const res = await fetch("/api/schedule/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title.trim(),
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
          division: form.division,
          serviceAreaId: form.serviceAreaId || undefined,
          assignedUserId: form.assignedUserId || undefined,
          customerId: customer.id,
          propertyId: property?.id || undefined,
          zip: form.zip.trim() || property?.zip || customer.zip || undefined,
          address: property?.address || customer.address || undefined,
          city: property?.city || customer.city || undefined,
          state: property?.state || customer.state || undefined,
          isCallback: form.isCallback,
          notifyCustomer: form.notifyCustomer,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? "Failed to create visit");
        return;
      }
      const visit = await res.json();
      if (visit.warning) toast.warning(visit.warning);
      onClose();
      router.push(`/visits/${visit.id}`);
    } catch {
      toast.error("Could not confirm the visit. Check the schedule before trying again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <button type="button" className="absolute inset-0 bg-black/40" aria-label="Close" disabled={saving} onClick={onClose} />
      <div ref={panel} role="dialog" aria-modal="true" aria-label="Schedule visit" className="relative z-10 max-h-[90dvh] overflow-y-auto w-full max-w-md rounded-lg border bg-background shadow-lg">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 className="font-semibold">Add visit for {customer.name}</h2>
          <Button aria-label="Close" disabled={saving} variant="ghost" size="icon" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>
        <form onSubmit={submit} className="grid gap-3 p-4">
          <Input
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="Visit title"
            required
            autoFocus
          />
          <select
            value={form.division}
            onChange={(e) => setForm({ ...form, division: e.target.value as "SERVICE" | "INSTALL" | "HOLIDAY_LIGHTS" })}
            className={selectClassName}
          >
            <option value="SERVICE">Service</option>
            <option value="INSTALL">Install</option>
            <option value="HOLIDAY_LIGHTS">Holiday Lights</option>
          </select>
          <Input
            type="date"
            value={form.date}
            onChange={(e) => setForm({ ...form, date: e.target.value })}
            required
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="time"
              value={form.startTime}
              onChange={(e) => setForm({ ...form, startTime: e.target.value })}
              required
            />
            <Input
              type="time"
              value={form.endTime}
              onChange={(e) => setForm({ ...form, endTime: e.target.value })}
              required
            />
          </div>
          <select
            value={form.serviceAreaId}
            onChange={(e) => setForm({ ...form, serviceAreaId: e.target.value })}
            className={selectClassName}
          >
            <option value="">Service area</option>
            {filterOptions.serviceAreas.map((area) => (
              <option key={area.id} value={area.id}>
                {area.name}
              </option>
            ))}
          </select>
          {properties.length > 0 && (
            <select
              value={form.propertyId}
              onChange={(e) => {
                const prop = properties.find((p) => p.id === e.target.value);
                setForm({
                  ...form,
                  propertyId: e.target.value,
                  zip: prop?.zip ?? form.zip,
                });
              }}
              className={selectClassName}
            >
              {properties.map((property) => (
                <option key={property.id} value={property.id}>
                  {property.name}
                  {property.address ? ` — ${property.address}` : ""}
                </option>
              ))}
            </select>
          )}
          <select
            value={form.assignedUserId}
            onChange={(e) => setForm({ ...form, assignedUserId: e.target.value })}
            className={selectClassName}
            required
          >
            <option value="">Assign technician (required)</option>
            {filterOptions.employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name}
              </option>
            ))}
          </select>
          <Input
            value={form.zip}
            onChange={(e) => setForm({ ...form, zip: e.target.value })}
            placeholder="Zip (if no service area)"
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.isCallback}
              onChange={(e) => setForm({ ...form, isCallback: e.target.checked })}
            />
            Callback visit
          </label>
          <label className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.notifyCustomer}
              onChange={(e) => setForm({ ...form, notifyCustomer: e.target.checked })}
            />
            <span>
              <span className="block font-medium">Notify customer</span>
              <span className="block text-xs text-muted-foreground">
                Send the scheduled-visit notification after saving.
              </span>
            </span>
          </label>
          <div className="flex gap-2 pt-1">
            <Button type="submit" disabled={saving}>
              {saving ? "Creating..." : "Create visit"}
            </Button>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
