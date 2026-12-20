import { createHash, randomUUID } from "node:crypto";
import { load } from "cheerio/slim";
import robotsParser from "robots-parser";
import { prisma } from "@/lib/prisma";
import { readResponseBufferLimited } from "@/lib/security/outbound-fetch";

const origin = "https://www.stormsprinklers.com";
const host = new URL(origin).hostname;
const key = "9df840e1193841fa946afb71e983a4d2";
const keyLocation = origin + "/" + key + ".txt";
export const agents = ["OAI-SearchBot", "Claude-SearchBot", "Googlebot", "bingbot"];
type Hashes = Record<string, string>;
export type SeoRun = {
  at: string;
  pages: number;
  healthy: number;
  issues: string[];
  probes: Record<string, string>;
  urls: string[];
  status?: number;
  error?: string;
};
type State = { hashes?: Hashes; runs?: SeoRun[] };
export type SeoReport = { runs: SeoRun[]; hits: Record<string, number> };

export function sitemapUrls(xml: string) {
  const $ = load(xml, { xml: true });
  const urls = $("urlset > url > loc").toArray().map(node => new URL($(node).text().trim()));
  if (!xml.trim().endsWith("</urlset>") || !urls.length || urls.length > 400 ||
      urls.some(u => u.origin !== origin || u.username || u.password || u.search || u.hash ||
        /^\/(api|admin-console|_next)(\/|$)/i.test(u.pathname))) {
    throw new Error("Unexpected or incomplete sitemap");
  }
  return [...new Set(urls.map(u => u.href))];
}

export function pageCheck(html: string, url: string, header = "") {
  const $ = load(html);
  const robots = $("meta[name=robots],meta[name=googlebot]").toArray()
    .map(node => $(node).attr("content")).join(" ");
  if (/\b(noindex|none)\b/i.test(header + " " + robots)) throw new Error("Indexing blocked");
  const canonical = $('link[rel="canonical"]').attr("href");
  if (!canonical || new URL(canonical, url).href !== url) throw new Error("Canonical mismatch");
  const title = $("title").first().text();
  const description = $('meta[name="description"]').attr("content");
  if (!title || !description) throw new Error("Missing title or description");
  const schema = $('script[type="application/ld+json"]').toArray().map(node => JSON.parse($(node).text()));
  const graph = schema.flatMap(entry => entry["@graph"] ?? entry);
  const business = graph.find(entry => ["LocalBusiness", "HomeAndConstructionBusiness"].includes(entry["@type"]));
  const path = new URL(url).pathname;
  if (business && (business["@id"] !== origin + "/#organization" ||
      !business.sameAs?.some((v: string) => v.includes("ChIJq54JRftPbkQRdh-2tyg5yYA")))) {
    throw new Error("Business identity mismatch");
  }
  if (path === "/" && (!business || business.sameAs.length < 4)) throw new Error("Check business profiles");
  const service = graph.find(entry => entry["@type"] === "Service");
  if (["/guides", "/careers"].includes(path) && (service || !graph.some(e => e["@type"] === "CollectionPage"))) {
    throw new Error("Check collection schema");
  }
  if ((path === "/sprinkler-repair" || path.startsWith("/sprinkler-repair-installation/")) && !service) {
    throw new Error("Missing service schema");
  }
  if (service && service.provider?.["@id"] !== origin + "/#organization") throw new Error("Incorrect provider");
  const areas = [service?.areaServed].flat();
  if (areas.some(area => area?.["@type"] === "City" && /\bcount(?:y|ies)\b/i.test(area.name))) {
    throw new Error("Service area lists counties as a city");
  }
  // Ignore Next.js hydration scripts, styling and build-specific asset names.
  $("script,style,noscript,svg,header,footer,nav").remove();
  const main = $("main").length ? $("main") : $("body");
  const text = main.text().replace(/\s+/g, " ").trim();
  if (!text) throw new Error("Missing page content");
  const media = main.find("img").toArray().map(node => [$(node).attr("alt"), $(node).attr("src")]);
  return createHash("sha256").update(JSON.stringify([title, description, text, schema, media])).digest("hex");
}

export function changedUrls(accepted: Hashes, current: Hashes) {
  return Object.keys(current).filter(url => current[url] !== accepted[url]);
}

async function visit(url: string, agent = "StormCRM-SEO-Bot") {
  if (new URL(url).origin !== origin) throw new Error("Outside monitored website");
  return fetch(url, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(9000),
    headers: { "user-agent": agent, "x-storm-seo-probe": "1" } });
}

async function content(response: Response) {
  if (response.status !== 200) throw new Error("HTTP " + response.status);
  return (await readResponseBufferLimited(response, 4_000_000)).toString("utf8");
}

const reason = (e: unknown) => e instanceof Error ? e.message.slice(0, 120) : "Request failed";

async function crawl(run: SeoRun, accepted: Hashes, signal: AbortSignal) {
  const xml = await content(await visit(origin + "/sitemap.xml"));
  const urls = sitemapUrls(xml);
  run.pages = urls.length;
  const robotsUrl = origin + "/robots.txt";
  const rules = await content(await visit(robotsUrl));
  if (!rules.includes(origin + "/sitemap.xml")) throw new Error("Sitemap missing from robots.txt");
  const robots = robotsParser(robotsUrl, rules);
  const current: Hashes = {};
  const jobs = urls.map(url => async () => {
    try {
      if (!robots.isAllowed(url, "StormCRM-SEO-Bot")) throw new Error("Radar blocked in robots.txt");
      const response = await visit(url);
      current[url] = pageCheck(await content(response), url, response.headers.get("x-robots-tag") ?? "");
      run.healthy++;
    } catch (e) {
      run.issues.push(new URL(url).pathname + " — " + reason(e));
    }
  });
  for (const agent of agents) {
    jobs.push(async () => {
      try {
        const blocked = urls.filter(url => !robots.isAllowed(url, agent));
        if (blocked.length) throw new Error("robots.txt blocks " + blocked.length + " URLs");
        for (const path of ["/", "/sprinkler-repair", "/sprinkler-repair-installation/orem"]) {
          const response = await visit(origin + path, agent);
          const html = await content(response);
          if (!/<h1[ >]/i.test(html) || response.headers.has("x-vercel-mitigated")) throw new Error("Check response");
        }
        run.probes[agent] = "Passed";
      } catch (e) {
        run.probes[agent] = reason(e);
        run.issues.push(agent + " — " + reason(e));
      }
    });
  }
  // Only report removals when the previous public URL now redirects or is gone.
  const missing = Object.keys(accepted).filter(url => !urls.includes(url));
  if (missing.length > Math.max(10, Object.keys(accepted).length / 4)) throw new Error("Large sitemap drop requires review");
  for (const url of missing) {
    jobs.push(async () => {
      try {
        const response = await visit(url);
        await response.body?.cancel();
        if ([301, 308, 404, 410].includes(response.status)) current[url] = "removed";
        else run.issues.push(new URL(url).pathname + " missing from sitemap, HTTP " + response.status);
      } catch (e) { run.issues.push(new URL(url).pathname + " — " + reason(e)); }
    });
  }
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (jobs.length) {
      signal.throwIfAborted();
      await jobs.shift()!();
    }
  }));
  run.urls = changedUrls(accepted, current).sort();
  if ((await content(await visit(keyLocation))).trim() !== key) throw new Error("IndexNow key mismatch");
  return current;
}

export async function monitorReport(companyId: string): Promise<SeoReport> {
  const [row] = await prisma.$queryRaw<{ state: State }[]>`
    SELECT "state" FROM "TechnicalSeoMonitor" WHERE "companyId" = ${companyId}`;
  const totals = await prisma.$queryRaw<{ bot: string; total: number }[]>`
    SELECT "bot", sum("hits")::int AS total FROM "SeoCrawlerDaily"
    WHERE "companyId" = ${companyId} AND "day" >= (now() AT TIME ZONE 'UTC')::date - 6 GROUP BY "bot"`;
  return { runs: row?.state.runs ?? [], hits: Object.fromEntries(totals.map(t => [t.bot, t.total])) };
}

export async function runMonitor() {
  const companies = await prisma.company.findMany({
    where: { name: "Storm Sprinklers", website: { in: [host, origin, origin + "/", "stormsprinklers.com"] } },
    select: { id: true },
  });
  if (companies.length !== 1) throw new Error("Check Storm website configuration");
  const companyId = companies[0].id;
  const lease = randomUUID();
  const [row] = await prisma.$queryRaw<{ state: State }[]>`
    INSERT INTO "TechnicalSeoMonitor" ("companyId", "leaseId", "leaseUntil")
    VALUES (${companyId}, ${lease}, now() + interval '5 minutes')
    ON CONFLICT ("companyId") DO UPDATE SET "leaseId" = EXCLUDED."leaseId", "leaseUntil" = EXCLUDED."leaseUntil"
    WHERE "TechnicalSeoMonitor"."leaseUntil" IS NULL OR "TechnicalSeoMonitor"."leaseUntil" < now()
    RETURNING "state"`;
  if (!row) return null;
  const run: SeoRun = { at: new Date().toISOString(), pages: 0, healthy: 0, issues: [], probes: {}, urls: [] };
  const accepted = row.state.hashes ?? {};
  try {
    const current = await crawl(run, accepted, AbortSignal.timeout(120000));
    if (run.urls.length) {
      const response = await fetch("https://api.indexnow.org/indexnow", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ host, key, keyLocation, urlList: run.urls }),
      });
      run.status = response.status;
      if (![200, 202].includes(response.status)) throw new Error("IndexNow HTTP " + response.status);
      for (const url of run.urls) {
        if (current[url] === "removed") delete accepted[url];
        else accepted[url] = current[url];
      }
    }
  } catch (e) { run.error = reason(e); }
  const state = JSON.stringify({ hashes: accepted, runs: [run, ...(row.state.runs ?? [])].slice(0, 120) });
  const saved = await prisma.$executeRaw`
    UPDATE "TechnicalSeoMonitor" SET "state" = ${state}::jsonb, "leaseUntil" = NULL, "leaseId" = NULL
    WHERE "companyId" = ${companyId} AND "leaseId" = ${lease}`;
  if (!saved) throw new Error("Monitor lease expired");
  return run;
}
