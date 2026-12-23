"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

type VisitProfitData = {
  revenue: number;
  lineItemCost: number;
  actualLaborCost: number;
  estimatedCommission: number;
  grossProfit: number;
  netProfit: number;
  marginPercent: number;
  breakdown: { label: string; amount: number }[];
  notes: string[];
  incomplete:boolean;
  report:{id:string;name:string;expected:number;quantity:number;unitCost:number|null}[]|null;
};

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

type Props = {
  visitId: string;
};

export function VisitProfitSection({ visitId }: Props) {
  const [profit, setProfit] = useState<VisitProfitData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const load = () => {
    setLoading(true);
    fetch(`/api/visits/${visitId}/profit`, { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        if (data.error) {
          toast.error(data.error);
          return;
        }
        setProfit(data);
      })
      .catch((error) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          toast.error("Failed to load profit analysis");
        }
      })
      .finally(() => setLoading(false));
    };
    load();
    window.addEventListener("visit-job-costs-updated", load);
    return () => {
      controller.abort();
      window.removeEventListener("visit-job-costs-updated", load);
    };
  }, [visitId]);

  if (loading) {
    return (
      <div className="rounded-lg border border-border bg-white p-4">
        <h3 className="text-sm font-semibold">Visit profit</h3>
        <p className="mt-2 text-sm text-muted-foreground">Loading...</p>
      </div>
    );
  }

  if (!profit) return null;

  return (
    <div className="rounded-lg border border-border bg-white p-4">
      <h3 className="text-sm font-semibold">Visit profit</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Revenue minus line-item costs, visit labor, and estimated commission.
      </p>

      {profit.report && <div className="mt-4 rounded-lg bg-muted p-3 text-sm">
        <h4 className="font-semibold">Submitted cost report</h4>
        {!profit.report.length ? <p>No materials used</p> : <>
          <div className="mt-2 grid grid-cols-3 text-xs text-muted-foreground"><span>Expected</span><span>Used</span><span className="text-right">Actual cost</span></div>
          {profit.report.map(p=><div key={p.id} className="mt-2 border-t py-1">
            <p className="break-words">{p.name}</p>
            <div className="grid grid-cols-3 tabular-nums"><span>{p.expected}</span>
              <strong>{p.quantity}</strong>
              <span className="text-right">{!p.quantity ? "$0.00" : p.unitCost==null?"Unpriced":formatCurrency(p.unitCost*p.quantity)}</span>
            </div>
          </div>)}
        </>}
      </div>}
      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Revenue</dt>
          <dd className="font-medium">{formatCurrency(profit.revenue)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Materials and direct costs</dt>
          <dd>−{formatCurrency(profit.lineItemCost)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Before labor</dt>
          <dd className="font-medium">{profit.incomplete?"Incomplete":formatCurrency(profit.grossProfit)}</dd>
        </div>
        {profit.actualLaborCost > 0 ? (
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Actual visit labor</dt>
            <dd>−{formatCurrency(profit.actualLaborCost)}</dd>
          </div>
        ) : null}
        {profit.estimatedCommission > 0 ? (
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Est. commission</dt>
            <dd>−{formatCurrency(profit.estimatedCommission)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between border-t border-border pt-2">
          <dt className="font-semibold">Gross profit after labor</dt>
          <dd
            className={`font-semibold ${profit.netProfit >= 0 ? "text-green-700" : "text-red-600"}`}
          >
            {profit.incomplete?"Incomplete":formatCurrency(profit.netProfit)}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Gross margin</dt>
          <dd>{profit.incomplete?"—":profit.marginPercent.toFixed(1)+"%"}</dd>
        </div>
      </dl>

      {profit.notes.length > 0 ? (
        <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
          {profit.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
