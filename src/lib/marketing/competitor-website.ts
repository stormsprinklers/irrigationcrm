import { load } from "cheerio/slim";
import robotsParser from "robots-parser";
import { fetchSitemapPages } from "@/lib/marketing/sitemap-pages";
import { readResponseBufferLimited, safeOutboundFetch } from "@/lib/security/outbound-fetch";

const crawlerName = "StormCRM-SEO-Bot";
const pageLimit = 12;
const cleanText = (value: string) => value.replace(/\s+/g, " ").trim();

function webUrl(value: string | undefined, base: string) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value, base);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

export function analyzePageHtml(html: string, url: string, robotsHeader = "") {
  const $ = load(html);
  const title = cleanText($("head title").first().text());
  const meta = (name: string) => cleanText($(`head meta[name="${name}" i]`).first().attr("content") ?? "");
  const metaDescription = meta("description");
  const robots = [meta("robots"), meta("googlebot"), robotsHeader].filter(Boolean);
  const canonical = webUrl($('head link[rel~="canonical" i]').first().attr("href"), url)?.href ?? null;
  const headings = Object.fromEntries(["h1", "h2", "h3", "h4", "h5", "h6"].map((tag) => [
    tag,
    $(tag).map((_, node) => cleanText($(node).text())).get(),
  ]));
  const hostname = new URL(url).hostname.replace(/^www\./i, "");
  const links = $("a[href]").toArray().flatMap((node) => {
    const target = webUrl($(node).attr("href"), url);
    if (!target) return [];
    return [{ url: target.href, label: cleanText($(node).text()), internal: target.hostname.replace(/^www\./i, "") === hostname }];
  });
  const serviceLinks = links.flatMap((link) => {
    const path = new URL(link.url).pathname;
    if (!link.internal || !link.label || !/\/services?\/[^/]+\/?$/i.test(path)) return [];
    return [{ name: link.label, url: link.url, source: "WEBSITE_SERVICE_LINK" }];
  });
  const schemaTypes = new Set<string>();
  const serviceNames = new Set<string>();
  for (const node of $('script[type="application/ld+json"]').toArray()) {
    let data: unknown;
    try { data = JSON.parse($(node).text()); } catch { continue; }
    const pending = [data];
    while (pending.length) {
      const value = pending.pop();
      if (!value || typeof value !== "object") continue;
      const object = value as Record<string, unknown>;
      const types = Array.isArray(object["@type"]) ? object["@type"] : [object["@type"]];
      const names = types.filter((type): type is string => typeof type === "string").map((type) => type.split("/").at(-1) ?? type);
      names.forEach((name) => schemaTypes.add(name));
      if (names.includes("Service") && typeof object.name === "string" && object.name.trim()) {
        serviceNames.add(cleanText(object.name));
      }
      for (const child of Object.values(object)) pending.push(child);
    }
  }
  const body = $("main").length ? $("main").first().clone() : $("body").clone();
  body.find("script, style, noscript, template, nav, footer, svg").remove();
  const wordCount = cleanText(body.text()).split(/\s+/).filter(Boolean).length;
  return {
    title: title || null,
    titleLength: title.length,
    metaDescription: metaDescription || null,
    metaDescriptionLength: metaDescription.length,
    canonical,
    robots,
    hasNoindex: robots.some((value) => /\b(?:noindex|none)\b/i.test(value)),
    language: $("html").attr("lang") ?? null,
    headings,
    h1Count: headings.h1.length,
    wordCount,
    images: $("img").length,
    imagesMissingAlt: $("img:not([alt])").length,
    internalLinks: new Set(links.filter((link) => link.internal).map((link) => link.url)).size,
    externalLinks: new Set(links.filter((link) => !link.internal).map((link) => link.url)).size,
    internalUrls: [...new Set(links.filter((link) => link.internal).map((link) => link.url))],
    schemaTypes: [...schemaTypes],
    serviceNames: [...serviceNames],
    serviceLinks,
  };
}

type PageResult = {
  url: string;
  finalUrl?: string;
  error?: string;
  statusCode?: number;
  responseTimeMs?: number;
} & Partial<ReturnType<typeof analyzePageHtml>>;

export async function crawlCompetitorWebsite(websiteUrl: string | null) {
  if (!websiteUrl) return null;
  const home = webUrl(/^https?:\/\//i.test(websiteUrl) ? websiteUrl : `https://${websiteUrl}`, websiteUrl);
  if (!home) return null;
  home.protocol = "https:";
  const host = home.hostname.replace(/^www\./i, "");
  const allowedHosts = [host, `www.${host}`];
  const signal = AbortSignal.timeout(48_000);
  const headers = { "User-Agent": `${crawlerName}/1.0` };
  const fetchPage = (url: string, timeoutMs: number) => safeOutboundFetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    headers,
    cache: "no-store",
  }, { allowedHosts });

  const robotsUrl = new URL("/robots.txt", home.origin).href;
  const robotsResponse = await fetchPage(robotsUrl, 5_000).catch(() => null);
  const robotsText = robotsResponse?.ok
    ? await readResponseBufferLimited(robotsResponse, 500_000).then((buffer) => buffer.toString("utf8")).catch(() => null)
    : "";
  const robots = robotsParser(robotsUrl, robotsText ?? "");
  const robotsUnavailable = robotsResponse == null || robotsText == null ||
    (!robotsResponse.ok && ![404, 410].includes(robotsResponse.status));
  const sitemap = await fetchSitemapPages({
    websiteUrl: home.origin,
    sitemapPaths: [...robots.getSitemaps().slice(0, 8), "/sitemap.xml", "/sitemap_index.xml", "/wp-sitemap.xml"],
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
  });

  async function inspect(url: string): Promise<PageResult> {
    if (robotsUnavailable || robots.isAllowed(url, crawlerName) === false) {
      return { url, error: robotsUnavailable ? "Could not verify robots.txt crawl rules" : "Blocked by robots.txt" };
    }
    try {
      const started = Date.now();
      const response = await fetchPage(url, 7_000);
      const finalUrl = response.url || url;
      const info = { url, finalUrl, statusCode: response.status, responseTimeMs: Date.now() - started };
      if (!response.ok || !/\b(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get("content-type") ?? "")) {
        await response.body?.cancel();
        return { ...info, error: response.ok ? "Response is not HTML" : `HTTP ${response.status}` };
      }
      const html = await readResponseBufferLimited(response, 2_000_000);
      return { ...info, ...analyzePageHtml(html.toString("utf8"), finalUrl, response.headers.get("x-robots-tag") ?? "") };
    } catch {
      return { url, error: "Page could not be fetched within the crawl limits" };
    }
  }

  const homepage = await inspect(home.href);
  const pageKey = (url: string) => {
    const page = new URL(url);
    return `${page.hostname.replace(/^www\./i, "")}${page.pathname.replace(/\/$/, "")}${page.search}`;
  };
  const links = homepage.internalUrls ?? [];
  const inventory = new Map<string, string>();
  for (const url of [homepage.finalUrl ?? home.href, ...(sitemap?.pageUrls ?? []), ...links]) {
    const page = webUrl(url, home.href);
    if (page && !/\.(?:pdf|jpe?g|png|gif|webp|zip|svg|xml|css|js)$/i.test(page.pathname)) {
      const key = pageKey(page.href);
      if (!inventory.has(key)) inventory.set(key, page.href);
    }
  }
  const pageUrls = [...inventory.values()].slice(0, 400);
  const priority = (url: string) => /\b(?:service|services|repair|installation|irrigation|sprinkler)\b/i.test(new URL(url).pathname) ? 0 : 1;
  const sample = pageUrls.slice(1).sort((a, b) => priority(a) - priority(b)).slice(0, pageLimit - 1);
  const inspected = [homepage];
  for (let index = 0; index < sample.length; index += 4) {
    inspected.push(...await Promise.all(sample.slice(index, index + 4).map(inspect)));
  }
  const websiteServices = new Map<string, { name: string; url: string; source: string }>();
  for (const page of inspected) {
    for (const service of page.serviceLinks ?? []) {
      websiteServices.set(`${service.url}|${service.name.toLowerCase()}`, service);
    }
    for (const name of page.serviceNames ?? []) {
      const url = page.finalUrl ?? page.url;
      websiteServices.set(`${url}|${name.toLowerCase()}`, { name, url, source: "WEBSITE_SERVICE_SCHEMA" });
    }
  }
  return {
    sourceUrl: sitemap?.sourceUrl ?? home.href,
    inventorySource: sitemap ? "SITEMAP_AND_LINKS" : links.length ? "HOMEPAGE_LINKS" : "HOMEPAGE_ONLY",
    pageUrls,
    totalCount: pageUrls.length,
    truncated: Boolean(sitemap?.truncated) || inventory.size > pageUrls.length,
    pageAnalysis: inspected.map(({ internalUrls: _links, serviceNames: _services, serviceLinks: _serviceLinks, ...page }) => page),
    websiteServices: [...websiteServices.values()],
  };
}
