"use client";

import { useEffect, useState } from "react";
import { intents, metricKey, terms, type Comparison, type Metric } from "@/lib/local-seo/city-comparison";

type Report = { cities: string[]; periods: {startDate: string; endDate: string}[]; latest: string; results: Comparison[] };

function Result({ current, prior }: { current?: Metric; prior?: Metric }) {
  return <td className="px-3 py-3 align-top tabular-nums">
    <div className="font-medium">{prior?.position.toFixed(1) ?? "—"} → {current?.position.toFixed(1) ?? "—"}</div>
    <div className="text-xs text-muted-foreground">{prior?.impressions ?? "—"} → {current?.impressions ?? "—"} impressions</div>
    <div className="text-xs text-muted-foreground">{prior?.clicks ?? "—"} → {current?.clicks ?? "—"} clicks</div>
  </td>;
}

export function CityComparison() {
  const [report, setReport] = useState<Report | null>(null);
  const [term, setTerm] = useState<string>(terms[0]);
  const [intent, setIntent] = useState<string>(intents[0]);
  const [city, setCity] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetch("/api/marketing/organic-seo/comparison?end=" + encodeURIComponent(end), { signal: controller.signal })
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Search Console unavailable");
        if (!controller.signal.aborted) setReport(data);
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [end]);
  if (!report && !error && !loading) return null;
  return <section className="mb-8 space-y-3 rounded-xl bg-card p-4 shadow-sm">
    <h2 className="font-semibold">City rankings by device</h2>
    <p className="text-sm text-muted-foreground">Google Search Console · US web results · Average position, lower is better. A dash means Google reported no row.</p>
    <div className="flex flex-wrap gap-3 text-sm [&_select]:rounded-md [&_select]:border [&_select]:bg-background [&_select]:p-2">
      <select aria-label="Search term" value={term} onChange={e => setTerm(e.target.value)}>{terms.map(v => <option key={v}>{v}</option>)}</select>
      <select aria-label="Search intent" value={intent} onChange={e => setIntent(e.target.value)}>{intents.map(v => <option key={v}>{v}</option>)}</select>
      <input className="min-w-0 rounded-md border bg-background p-2" placeholder="Filter cities" aria-label="Filter cities" value={city} onChange={e => setCity(e.target.value)} />
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => {
        e.preventDefault();
        setEnd(String(new FormData(e.currentTarget).get("end") || ""));
      }}>
        <label>Through <input key={end || report?.latest} name="end" type="date" className="bg-background" max={report?.latest} defaultValue={end || report?.latest} /></label>
        <button className="rounded-md bg-primary px-3 py-2 text-primary-foreground">Compare</button>
        <button type="button" onClick={() => setEnd("")}>Latest</button>
      </form>
    </div>
    <p className="text-sm">{intent === intents[0] ? 'Exact search “' + term + ' [city]” across the domain.' :
      'Exact search “' + term + (intent === intents[1] ? ' near me' : '') + '” by city landing page. Visitor location is unknown.'}</p>
    {loading ? <p role="status">Loading rankings…</p> : error ? <p role="alert">{error}</p> : report && <>
      <p className="text-xs text-muted-foreground">{report.periods.slice().reverse().map(p => p.startDate + " to " + p.endDate).join(" → ")}</p>
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-card"><tr>{["City", "Mobile", "Desktop"].map(h => <th key={h} className="p-3">{h}</th>)}</tr></thead>
          <tbody>{report.cities.filter(c => c.toLowerCase().includes(city.toLowerCase().trim())).map(c =>
            <tr className="border-t" key={c}><th scope="row" className="px-3 font-medium">{c}</th>
              {["MOBILE", "DESKTOP"].map(d => {
                const k = metricKey(c, term, intent, d);
                return <Result key={d} current={report.results[0][k]} prior={report.results[1][k]} />;
              })}
            </tr>)}</tbody>
        </table>
      </div>
    </>}
  </section>;
}
