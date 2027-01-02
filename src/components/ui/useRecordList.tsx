"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { PAGE_SIZE } from "@/lib/list-page";

type Filters = { page: number; search: string; status: string };
const defaults = { page: 1, search: "", status: "" };

export function useRecordList<T>(resource: string, enabled = true, category = "") {
  const [filters, setFilters] = useState<Filters | null>(null);
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<"loading" | "error" | "ready">("loading");
  const [failure, setFailure] = useState("");
  const toolbar = useRef<HTMLDivElement>(null);
  const restorePosition = useRef(0);
  const reload = useCallback(() => retry(n => n + 1), []);

  useEffect(() => {
    function restore() {
      const params = new URLSearchParams(window.location.search);
      const page = Number(params.get("page"));
      restorePosition.current = Number(history.state?.recordPosition) || 0;
      setFilters({
        page: Number.isSafeInteger(page) && page > 0 && page <= 999999 ? page : 1,
        status: params.get("status") || "",
        search: history.state?.recordSearch ?? "",
      });
    }
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  useEffect(() => {
    if (!enabled || !filters) return;
    const controller = new AbortController();
    const { signal } = controller;
    const params = new URLSearchParams({ page: String(filters.page) });
    if (filters.search.trim()) params.set("search", filters.search.trim());
    if (filters.status) params.set("status", filters.status);
    if (category) params.set("category", category);
    const timer = setTimeout(async () => {
      setState("loading");
      try {
        const res = await fetch("/api/" + resource + "?" + params, { signal });
        if (!res.ok) {
          if (signal.aborted) return;
          setFailure(res.status === 401 ? "Session expired. Sign in again." :
            res.status === 403 ? "You do not have access to these records." : "Could not load records.");
          setState("error");
          return;
        }
        const data = await res.json();
        if (!Array.isArray(data[resource]) || !Number.isInteger(data.total)) throw new Error();
        if (signal.aborted) return;
        const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        if (filters.page > last) {
          const url = new URL(location.href);
          if (last > 1) url.searchParams.set("page", String(last));
          else url.searchParams.delete("page");
          history.replaceState({recordSearch: filters.search}, "", url);
          setFilters({ ...filters, page: last });
          return;
        }
        setRows(data[resource]);
        setTotal(data.total);
        setState("ready");
      } catch {
        if (!signal.aborted) {
          setFailure(navigator.onLine === false ? "You’re offline." : "Could not load records.");
          setState("error");
        }
      }
    }, filters.search ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [resource, filters, enabled, category, attempt]);

  useEffect(() => {
    if (state !== "ready" || !toolbar.current) return;
    let parent = toolbar.current.parentElement;
    while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
    const surface = parent ?? document.scrollingElement;
    if (!surface) return;
    if (restorePosition.current) {
      surface.scrollTop = restorePosition.current;
      restorePosition.current = 0;
    }
    function remember(event: MouseEvent) {
      if (!(event.target instanceof Element) || !event.target.closest("a[href]")) return;
      history.replaceState({ recordSearch: filters?.search, recordPosition: surface?.scrollTop }, "", location.href);
    }
    document.addEventListener("click", remember, true);
    return () => document.removeEventListener("click", remember, true);
  }, [filters, state]);

  const { page, search, status } = filters ?? defaults;
  function update(change: Partial<Filters>) {
    const next = { page: 1, search, status, ...change };
    const url = new URL(window.location.href);
    if (next.page > 1) url.searchParams.set("page", String(next.page));
    else url.searchParams.delete("page");
    if (next.status) url.searchParams.set("status", next.status);
    else url.searchParams.delete("status");
    // Keep names and phone searches out of copied URLs.
    history.replaceState({ recordSearch: next.search }, "", url);
    setFilters(next);
    setState("loading");
  }
  const controls = (
    <div ref={toolbar} className="mb-2 flex flex-wrap items-center gap-2 text-sm">
      {state === "error" && (
        <div role="alert">{failure} <button className="underline" onClick={reload}>Retry</button></div>
      )}
      {state === "ready" && <span aria-live="polite">{total} {total === 1 ? "result" : "results"}</span>}
      {(page > 1 || total > PAGE_SIZE) && (
        <nav aria-label="Result pages" className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => update({ page: page - 1 })}>Previous</Button>
          <span>Page {page}</span>
          <Button size="sm" variant="outline" disabled={page * PAGE_SIZE >= total} onClick={() => update({ page: page + 1 })}>Next</Button>
        </nav>
      )}
    </div>
  );
  return { rows, search, statusFilter: status, loading: state === "loading", failed: state === "error",
    reload, controls, setSearch: (value: string) => update({ search: value }),
    setStatusFilter: (value: string) => update({ status: value }) };
}
