// Match actual hosts, never a word in a URL path or an unrelated domain.
export function websiteSource(bucket?: string | null, source?: string | null, referrer?: string | null, medium?: string | null) {
  const tag = source?.trim().toLowerCase();
  const original = bucket?.trim().toLowerCase();
  if (original && ["google_ads", "facebook_ads", "meta_ads", "other_paid"].includes(original)) return original;
  if (tag === "google" && /^(cpc|ppc|paid|paid_search)$/i.test(medium?.trim() ?? "")) return "google_ads";
  if (tag && ["gbp", "gmb", "google_business_profile"].includes(tag)) return "gbp";
  if (tag && ["chatgpt", "chatgpt.com", "chat.openai.com", "openai"].includes(tag)) return "chatgpt";
  if (tag === "gemini" || tag === "gemini.google.com") return "gemini";
  if (!tag && referrer) {
    let host = "";
    try { host = new URL(referrer).hostname.toLowerCase().replace(/^www\./, ""); } catch { /* malformed historical referrer */ }
    if (host === "gemini.google.com") return "gemini";
    if (host === "maps.google.com") return "gbp";
    if (host === "chatgpt.com" || host.endsWith(".chatgpt.com") || host === "chat.openai.com") return "chatgpt";
    if (original === "google_organic" && host && !/^google\.(?:com|[a-z]{2}|(?:com|co)\.[a-z]{2})$/.test(host)) {
      return host.endsWith(".stormsprinklers.com") || host === "stormsprinklers.com" ? original : "referral";
    }
  }
  return original || "unknown";
}
