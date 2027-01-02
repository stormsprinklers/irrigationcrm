"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Slot = { startAt: string; endAt: string };

type Props = {
  selected: Slot | null;
  onSelect: (slot: Slot) => void;
};

export function PortalSlotPicker({ selected, onSelect }: Props) {
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loading, setLoading] = useState(true);

  const [attempt, retry] = useState(0);
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(24);
  const [zone, setZone] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/portal/slots", { signal: controller.signal })
      .then(async r => {
        if (!r.ok) throw new Error(r.status === 401 ? "Please sign in again." :
          r.status === 403 ? "Scheduling is unavailable for this account." : "");
        const data = await r.json();
        if (!Array.isArray(data.slots)) throw new Error();
        if (controller.signal.aborted) return;
        setZone(data.timeZone);
        setSlots(data.slots);
      })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof Error && e.message.endsWith(".")
        ? e.message : "Could not load availability."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);

  if (error) return <p role="alert">{error} <button type="button" className="underline"
    onClick={() => { setError(""); setLoading(true); retry(n => n + 1); }}>Retry</button></p>;
  if (loading) return <p className="text-sm text-muted-foreground">Loading available times...</p>;
  if (!slots.length) return <p className="text-sm text-muted-foreground">No available time slots.</p>;

  const label = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {slots.slice(0, limit).map((slot) => {
        const active = selected?.startAt === slot.startAt;
        return (
          <Button
            key={slot.startAt}
            type="button"
            variant={active ? "default" : "outline"}
            className="justify-start text-left h-auto py-2"
            onClick={() => onSelect(slot)}
          >
            {label.format(new Date(slot.startAt))}
          </Button>
        );
      })}
      {slots.length > limit && <Button type="button" variant="outline" onClick={() => setLimit(n => n + 24)}>More times</Button>}
    </div>
  );
}
