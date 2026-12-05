import { readResponseBufferLimited, safeOutboundFetch } from "@/lib/security/outbound-fetch";

const DEFAULT_MAX_URLS = 400;
const FETCH_TIMEOUT_MS = 12_000;

export type SitemapPagesSnapshot = {
  sourceUrl: string;
  pageUrls: string[];
  totalCount: number;
  truncated: boolean;
};

function normalizeWebsiteBase(url: string): string {
  let base = url.trim();
  if (!base) return "";
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  return base.replace(/\/$/, "");
}

function extractLocUrls(xml: string): string[] {
  const urls: string[] = [];
  const pattern = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    const value = match[1]?.trim();
    if (value) urls.push(value.replace(/&amp;/g, "&"));
  }
  return urls;
}

function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex[\s>]/i.test(xml);
}

async function fetchXml(url: string, allowedHosts: string[], signal?: AbortSignal): Promise<string | null> {
  try {
    const res = await safeOutboundFetch(url, {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]) : AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        Accept: "application/xml,text/xml,*/*",
        "User-Agent": "StormCRM-SEO-Bot/1.0",
      },
      cache: "no-store",
    }, { allowedHosts });
    if (!res.ok) return null;
    const text = (await readResponseBufferLimited(res, 5_000_000)).toString("utf8");
    return text.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Fetch and parse the live sitemap XML for a website so SEO AI knows which pages exist.
 * Uses Search Console sitemap paths when provided, otherwise `{website}/sitemap.xml`.
 */
export async function fetchSitemapPages(params: {
  websiteUrl: string | null;
  sitemapPaths?: string[];
  maxUrls?: number;
  signal?: AbortSignal;
}): Promise<SitemapPagesSnapshot | null> {
  const base = params.websiteUrl ? normalizeWebsiteBase(params.websiteUrl) : "";
  if (!base) return null;
  let allowedHost: string;
  try {
    allowedHost = new URL(base).hostname;
  } catch {
    return null;
  }
  const bareHost = allowedHost.replace(/^www\./i, "");
  const allowedHosts = [bareHost, `www.${bareHost}`];

  const candidates = [
    ...(params.sitemapPaths ?? []).map((path) => path.trim()).filter(Boolean),
    `${base}/sitemap.xml`,
  ];
  const seenSources = new Set<string>();
  const uniqueSources: string[] = [];
  for (const candidate of candidates) {
    const normalized = candidate.startsWith("http") ? candidate : `${base}/${candidate.replace(/^\//, "")}`;
    if (!seenSources.has(normalized)) {
      seenSources.add(normalized);
      uniqueSources.push(normalized);
    }
  }

  const maxUrls = params.maxUrls ?? DEFAULT_MAX_URLS;
  const collected = new Set<string>();
  const fetched = new Set<string>();
  let incomplete = false;
  let sourceUrl = uniqueSources[0] ?? `${base}/sitemap.xml`;

  async function collectFromSitemap(sitemapUrl: string, depth: number): Promise<void> {
    if (fetched.has(sitemapUrl)) return;
    if (collected.size >= maxUrls || depth > 3 || fetched.size >= 24 || params.signal?.aborted) {
      incomplete = true;
      return;
    }
    fetched.add(sitemapUrl);
    const xml = await fetchXml(sitemapUrl, allowedHosts, params.signal);
    if (!xml) return;

    if (!sourceUrl) sourceUrl = sitemapUrl;

    const locs = extractLocUrls(xml).flatMap((value) => {
      try {
        const url = new URL(value, sitemapUrl);
        return allowedHosts.includes(url.hostname) && /^https?:$/.test(url.protocol) && !url.username && !url.password
          ? [url.href] : [];
      } catch {
        return [];
      }
    });
    if (!locs.length) return;

    if (isSitemapIndex(xml)) {
      for (const child of locs) {
        if (collected.size >= maxUrls) break;
        await collectFromSitemap(child, depth + 1);
      }
      return;
    }

    for (const url of locs) {
      if (collected.size >= maxUrls) break;
      collected.add(url);
    }
  }

  for (const sitemapUrl of uniqueSources) {
    if (collected.size >= maxUrls) break;
    await collectFromSitemap(sitemapUrl, 0);
    if (collected.size > 0) {
      sourceUrl = sitemapUrl;
      break;
    }
  }

  if (!collected.size) return null;

  const pageUrls = [...collected].sort((a, b) => a.localeCompare(b));
  return {
    sourceUrl,
    pageUrls,
    totalCount: pageUrls.length,
    truncated: incomplete || pageUrls.length >= maxUrls,
  };
}

/** Compact paths for the AI prompt (e.g. /sprinkler-repair instead of full URL). */
export function sitemapPathsForPrompt(snapshot: SitemapPagesSnapshot): string[] {
  let base: string | null = null;
  try {
    const origin = new URL(snapshot.sourceUrl).origin;
    base = origin;
  } catch {
    base = null;
  }

  return snapshot.pageUrls.map((url) => {
    if (base && url.startsWith(base)) {
      const path = url.slice(base.length) || "/";
      return path.startsWith("/") ? path : `/${path}`;
    }
    try {
      const parsed = new URL(url);
      return `${parsed.pathname}${parsed.search}`;
    } catch {
      return url;
    }
  });
}
