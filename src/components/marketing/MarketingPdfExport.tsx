"use client";

import { useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

type RangeChoice = "7" | "28" | "30" | "90" | "180" | "365" | "custom";

export function MarketingPdfExport({
  kind,
  defaultDays = 30,
}: {
  kind: "seo" | "google-business";
  defaultDays?: 28 | 30;
}) {
  const now = useMemo(() => new Date(), []);
  const today = format(now, "yyyy-MM-dd");
  const earliest = format(subDays(now, 486), "yyyy-MM-dd");
  const [choice, setChoice] = useState<RangeChoice>(String(defaultDays) as RangeChoice);
  const [start, setStart] = useState(format(subDays(now, defaultDays - 1), "yyyy-MM-dd"));
  const [end, setEnd] = useState(today);
  const validCustom = choice !== "custom" || (start >= earliest && start <= end && end <= today);
  const query = choice === "custom"
    ? new URLSearchParams({ start, end }).toString()
    : new URLSearchParams({ days: choice }).toString();

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <label className="sr-only" htmlFor={`${kind}-pdf-range`}>PDF report date range</label>
      <select
        id={`${kind}-pdf-range`}
        className="h-8 rounded-md border border-input bg-background px-2 text-xs shadow-sm"
        value={choice}
        onChange={(event) => setChoice(event.target.value as RangeChoice)}
      >
        <option value="7">Last 7 days</option>
        <option value="28">Last 28 days</option>
        <option value="30">Last 30 days</option>
        <option value="90">Last 90 days</option>
        <option value="180">Last 180 days</option>
        <option value="365">Last 1 year (monthly)</option>
        <option value="custom">Custom dates</option>
      </select>
      {choice === "custom" ? (
        <>
          <label className="sr-only" htmlFor={`${kind}-pdf-start`}>Report start date</label>
          <input
            id={`${kind}-pdf-start`}
            type="date"
            min={earliest}
            max={end || today}
            value={start}
            onChange={(event) => setStart(event.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs shadow-sm"
          />
          <span className="text-xs text-muted-foreground">to</span>
          <label className="sr-only" htmlFor={`${kind}-pdf-end`}>Report end date</label>
          <input
            id={`${kind}-pdf-end`}
            type="date"
            min={start || earliest}
            max={today}
            value={end}
            onChange={(event) => setEnd(event.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs shadow-sm"
          />
        </>
      ) : null}
      <Button size="sm" variant="outline" asChild={validCustom} disabled={!validCustom}>
        {validCustom ? (
          <a href={`/api/marketing/reports/${kind}?${query}&format=pdf`}>
            <Download className="mr-1 h-4 w-4" />
            PDF
          </a>
        ) : (
          <span>
            <Download className="mr-1 h-4 w-4" />
            PDF
          </span>
        )}
      </Button>
      <Button size="sm" variant="outline" asChild={validCustom} disabled={!validCustom}>
        {validCustom ? (
          <a href={`/api/marketing/reports/${kind}?${query}&format=csv`}>
            <Download className="mr-1 h-4 w-4" />
            CSV
          </a>
        ) : (
          <span>
            <Download className="mr-1 h-4 w-4" />
            CSV
          </span>
        )}
      </Button>
    </div>
  );
}

