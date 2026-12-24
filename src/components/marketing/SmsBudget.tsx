"use client";

import { useState } from "react";
import { useCompanyBrand } from "@/components/layout/CompanyBrandProvider";
import { campaignSms, smsUnits, smsCost, overBudget } from "@/lib/marketing/sms-budget";

export function SmsBudget({ text }: { text: string }) {
  const { brand } = useCompanyBrand();
  const [count, setCount] = useState("100");
  const preview = campaignSms(brand.companyName, text);
  const { unicode, segments } = smsUnits(preview);
  const invalid = overBudget(brand.companyName, text);
  return (
    <div className="mt-2 space-y-2 rounded-md border p-3 text-xs">
      <p aria-live="polite" className={invalid ? "font-semibold text-red-600" : "font-medium"}>
        {preview.length}/160 characters including sender and opt-out · {segments} SMS segment{segments === 1 ? "" : "s"}
        {invalid && " · Shorten before saving"}
      </p>
      <p className="whitespace-pre-wrap break-words">{preview}</p>
      {unicode && <p>Unicode reduces the single-segment limit to 70. Try plain quotes and remove emoji.</p>}
      <label>Estimated recipients <input type="number" min="1" step="1" value={count}
        className="w-20 rounded border bg-transparent p-1" onChange={e => setCount(e.target.value)} /></label>
      <p>Estimated send cost {smsCost(segments * Math.max(0, Math.floor(Number(count))))}</p>
      <p className="text-muted-foreground">US SMS including estimated carrier fees. Personalization can change the count. Messages over 160 after merging will be skipped.</p>
    </div>
  );
}
