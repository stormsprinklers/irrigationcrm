"use client";

import { settingsChanges, settingsRequest } from "@/lib/company/settings-changes";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { CompanySettingsDTO } from "@/lib/company/types";

export function useCompanySettings() {
  const [company, setCompany] = useState<CompanySettingsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const baseline = useRef<CompanySettingsDTO | null>(null);
  const [attempt, retry] = useState(0);
  const failed = !loading && !company;

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/settings/company", { signal: controller.signal })
      .then(async r => {
        if (!r.ok) throw new Error();
        const data = await r.json();
        if (!data?.id) throw new Error();
        if (!controller.signal.aborted) {
          baseline.current = data;
          setCompany(data);
        }
      })
      .catch(() => { if (!controller.signal.aborted) toast.error("Failed to load settings"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);

  function reloadSettings() {
    setLoading(true);
    retry(n => n + 1);
  }

  async function save(patch: Partial<CompanySettingsDTO>) {
    const original = baseline.current;
    if (!original || saving) return;
    const payload = settingsRequest(original, patch);
    if (!payload) { toast.message("No changes to save"); return; }
    setSaving(true);
    try {
      const res = await fetch("/api/settings/company", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "Failed to save");
      if (!data?.id || data.id !== original.id) throw new Error("Could not confirm the saved settings");
      baseline.current = data;
      setCompany(current => current ? { ...data, ...settingsChanges(patch, current) } : data);
      toast.success("Settings saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  return { failed, reloadSettings, company, setCompany, loading, saving, save };
}
