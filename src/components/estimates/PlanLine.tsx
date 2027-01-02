"use client";

import { useEffect, useState } from "react";
import { CalendarSync } from "lucide-react";
import { formatCurrency } from "@/lib/maintenance-plans/format";

export type PlanLine = { name: string; zones: number; amount: number; frequency: string };

export function usePlanLine(id: string, active: boolean) {
  const [saved, setSaved] = useState<{id: string; plan: PlanLine | null} | null>(null);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    fetch("/api/estimates/" + encodeURIComponent(id) + "/plan", { signal: controller.signal, cache: "no-store" })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted) setSaved({id, plan: data?.offer ?? null});
      })
      .catch(() => { if (!controller.signal.aborted) setSaved(null); });
    return () => controller.abort();
  }, [id, active]);
  return saved?.id === id ? saved.plan : null;
}

export function planPrice(plan: PlanLine) {
  return formatCurrency(plan.amount) + suffix(plan);
}

function suffix(plan: PlanLine) {
  switch (plan.frequency) {
    case "MONTHLY": return "/mo";
    case "QUARTERLY": return "/quarter";
    case "ANNUAL": return "/yr";
    default: return "";
  }
}

export function PlanRow({plan}: {plan: PlanLine}) {
  return <div className="flex items-center justify-between gap-3 text-sm">
    <div>
      <div className="font-medium">{plan.name}</div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-1 font-medium text-sky-800">
          <CalendarSync className="size-3" aria-hidden="true" />
          {suffix(plan) ? "Recurring" : "Upfront"}
        </span>
        {plan.zones} {plan.zones === 1 ? "zone" : "zones"}
      </div>
    </div>
    <span className="shrink-0 font-medium tabular-nums">{planPrice(plan)}</span>
  </div>;
}

export function PlanTotal({plan}: {plan: PlanLine}) {
  return <div className="flex justify-between gap-2 font-semibold">
    <span>{suffix(plan) ? "Recurring total" : "Upfront plan total"}</span>
    <span className="tabular-nums">{planPrice(plan)}</span>
  </div>;
}
