"use client";

import { useRef, useState } from "react";

export function useCreateRecord(resource: "leads" | "estimates") {
  const pending = useRef<{ key: string; body: string } | null>(null);
  const busy = useRef(false);
  const [creating, setCreating] = useState(false);

  async function createRecord(body: string) {
    if (busy.current) return null;
    busy.current = true;
    setCreating(true);
    try {
      if (pending.current?.body !== body) pending.current = { key: crypto.randomUUID(), body };
      const response = await fetch("/api/" + resource, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": pending.current.key },
        body,
      });
      if (!response.ok) return null;
      const record = await response.json();
      if (typeof record?.id !== "string") return null;
      if (resource === "leads") pending.current = null;
      return record.id as string;
    } catch {
      return null;
    } finally {
      busy.current = false;
      setCreating(false);
    }
  }
  return { createRecord, creating };
}
