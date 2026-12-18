"use client";

import { useEffect, useState } from "react";
import type { SeoReport, SeoRun } from "@/lib/marketing/technical-seo";

function result(run: SeoRun) {
  if (run.error) return run.error;
  if (run.status === 202) return "202 · Key verification pending";
  if (run.status === 200) return "200 · Received";
  return run.issues.length ? "No eligible changes" : "No changes";
}

export function TechnicalSeoPanel() {
  const [report, setReport] = useState<SeoReport>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/marketing/seo/monitor", { cache: "no-store", signal: controller.signal })
      .then(res => {
        if (!res.ok) throw Error();
        return res.json();
      })
      .then(setReport)
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);
  if (error) return <p role="alert">Technical SEO monitoring is unavailable.</p>;
  if (!report) return <p className="text-sm">Loading technical SEO checks…</p>;
  const latest = report.runs[0];
  const lastSubmission = report.runs.find(run => run.status != null);
  if (!latest) return <p className="mb-6 text-sm">No technical SEO checks recorded yet.</p>;
  const stale = Date.now() - Date.parse(latest.at) > 8 * 3600_000;
  return (
    <section className="mb-8 rounded-xl border bg-card p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Technical SEO &amp; IndexNow</h2>
        <span className="text-muted-foreground">Every 6 hours · Last check {new Date(latest.at).toLocaleString()}</span>
      </div>
      {stale && <p className="mt-2 text-amber-700">Check overdue. Verify the Radar cron job.</p>}
      <div className="my-4 grid gap-4 sm:grid-cols-3">
        <div><p>Pages passing checks</p><strong>{latest.healthy} / {latest.pages}</strong></div>
        <div><p>URLs with changes</p><strong>{latest.urls.length}</strong></div>
        <div><p>IndexNow</p><strong className={latest.error ? "text-red-600" : ""}>{result(latest)}</strong></div>
      </div>
      {lastSubmission && <p className="mb-4 text-muted-foreground">
        Last IndexNow response · {new Date(lastSubmission.at).toLocaleString()} · {lastSubmission.urls.length} URLs · {result(lastSubmission)}
      </p>}
      {latest.issues.length > 0 && <details open className="mb-4">
        <summary className="cursor-pointer font-medium text-amber-700">{latest.issues.length} issues to review</summary>
        <ul className="max-h-48 overflow-auto break-words">{latest.issues.map((item,i) => <li key={i}>{item}</li>)}</ul>
      </details>}
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {["OAI-SearchBot", "Claude-SearchBot", "Googlebot", "bingbot"].map(bot => (
          <div key={bot} className="rounded-lg border p-3">
            <h3 className="font-medium">{bot}</h3>
            <p>Access test · {latest.probes[bot] ?? "Unavailable"}</p>
            <p>{report.hits[bot.toLowerCase()] ?? 0} observed requests</p>
          </div>
        ))}
      </div>
      <p className="my-3 text-xs text-muted-foreground">
        Access tests check robots.txt and three public pages. Counts cover seven UTC calendar days including today.
        They use self-reported crawler names and exclude Radar tests. IndexNow receipt does not confirm indexing.
      </p>
      <details>
        <summary className="cursor-pointer font-medium">Check history and changed URLs</summary>
        <div className="max-h-72 overflow-y-auto">
          {report.runs.map(run => <details key={run.at} className="border-b py-2">
            <summary className="cursor-pointer">{new Date(run.at).toLocaleString()} · {result(run)} · {run.urls.length} URLs · {run.issues.length} issues</summary>
            {run.issues.map((issue,i) => <p key={i}>{issue}</p>)}
            {run.urls.map(url => <a className="block break-all underline" key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}
          </details>)}
        </div>
      </details>
    </section>
  );
}
