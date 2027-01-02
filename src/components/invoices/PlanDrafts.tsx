"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

type Draft = { id: string; customerId: string; name: string; plan: string; cents: number; dueDate: string };
function summary(row: Draft) {
  return [row.name, row.plan, row.dueDate.slice(0, 10), "$" + (row.cents / 100).toFixed(2)].join(" · ");
}

export function PlanDrafts({ onCreated }: { onCreated: () => void }) {
  const [items, setItems] = useState<Draft[] | null>(null);
  const [selected, select] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const url = "/api/invoices/plan-drafts";
  async function review() {
    setBusy(true);
    try {
      const response = await fetch(url);
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.drafts)) throw new Error();
      setItems(data.drafts);
    } catch { toast.error("Could not load overdue plans. Try again."); }
    finally { setBusy(false); }
  }
  async function create() {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selected.id, customerId: selected.customerId, dueDate: selected.dueDate, cents: selected.cents }) });
      if (!response.ok) throw new Error();
      toast.success("Draft created. No payment or message was sent.");
      onCreated();
    } catch { toast.error("Could not confirm this draft. Refresh the list before retrying."); }
    finally { select(null); setItems(null); setBusy(false); }
  }
  return <div className="mb-2">
    <Button size="sm" variant="outline" disabled={busy} onClick={() => items ? setItems(null) : void review()}>
      {items ? "Close plans" : busy ? "Loading..." : "Review overdue plans"}
    </Button>
    {items && !items.length && <p role="status">No overdue plans need a draft.</p>}
    {items?.map(row => <div key={row.id} className="flex flex-wrap justify-between gap-2 border-b py-2 text-sm">
      {summary(row)} <Button size="sm" disabled={busy} variant="outline" onClick={() => select(row)}>Create draft</Button>
    </div>)}
    {items?.length === 50 && <p>Showing the oldest 50 eligible periods.</p>}
    <ConfirmDialog open={!!selected} busy={busy} title="Create an unpaid draft?"
      description={selected ? summary(selected) + ". This does not charge or notify the customer." : ""}
      onConfirm={create} confirmLabel="Create draft" onCancel={() => select(null)} />
  </div>;
}
