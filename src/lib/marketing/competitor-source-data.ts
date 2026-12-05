type SourceRecord = Record<string, unknown>;

export function sourceObject(value: unknown): SourceRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as SourceRecord : {};
}

export function businessHours(value: unknown) {
  const record = sourceObject(value);
  return record.work_hours ?? sourceObject(record.work_time).work_hours ?? null;
}

function httpUrl(value: unknown, base?: string) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value, base);
    return /^https?:$/.test(parsed.protocol) && !parsed.username && !parsed.password ? parsed : null;
  } catch {
    return null;
  }
}

type RedirectOptions = { pending?: Set<string>; destinations?: ReadonlyMap<string, string | null> };

export function normalizeOrganicResult(value: unknown, redirects?: RedirectOptions): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeOrganicResult(item, redirects));
  if (!value || typeof value !== "object") return value;
  const item = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, normalizeOrganicResult(child, redirects)]));
  const url = httpUrl(item.url ?? item.google_redirect_url, "https://www.google.com");
  if (!url) return item;
  const googleRedirect = /^(?:(?:www|share)\.)?google\.(?:com|[a-z]{2}|(?:com|co)\.[a-z]{2})$/i.test(url.hostname) &&
    /^\/(?:url\/?$|goto(?:\/|$))/i.test(url.pathname);
  if (!googleRedirect) {
    const absolute = httpUrl(item.url);
    return absolute && (typeof item.domain === "string" || item.type === "organic")
      ? { ...item, domain: absolute.hostname }
      : item;
  }
  const isGoto = /^\/goto(?:\/|$)/i.test(url.pathname);
  const destination = [url.searchParams.get("url"), url.searchParams.get("q"), item.destination_url, redirects?.destinations?.get(url.href)]
    .map((target) => httpUrl(target))
    .find((target) => target && target.hostname !== url.hostname);
  const unavailable = Boolean(redirects?.destinations?.has(url.href)) || item.destination_status === "UNAVAILABLE";
  if (isGoto && !destination && !unavailable) redirects?.pending?.add(url.href);
  return {
    ...item,
    url: destination?.href ?? null,
    domain: destination?.hostname ?? null,
    google_redirect_url: url.href,
    destination_status: destination ? "RESOLVED" : unavailable ? "UNAVAILABLE" : "UNRESOLVED",
  };
}
