import { websiteSource } from "./website-source";
import type { AttributionFirstTouchMethod, Prisma } from "@prisma/client";

/** Normalized marketing channel taxonomy used for first-touch + reporting. */
export const ATTRIBUTION_CHANNELS = [
  "google_ads",
  "google_lsa",
  "meta_ads",
  "meta",
  "organic",
  "direct",
  "referral",
  "gbp",
  "other_paid",
  "unknown",
] as const;

export type AttributionChannel = (typeof ATTRIBUTION_CHANNELS)[number];

export const PAID_ATTRIBUTION_CHANNELS: AttributionChannel[] = [
  "google_ads",
  "google_lsa",
  "meta_ads",
  "other_paid",
];

export type AttributionInput = {
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  term?: string | null;
  content?: string | null;
  sourceBucket?: string | null;
  referrer?: string | null;
  trackingSource?: string | null;
  gclid?: string | null;
  gbraid?: string | null;
  wbraid?: string | null;
  fbc?: string | null;
  fbp?: string | null;
  metaLeadId?: string | null;
  userAgent?: string | null;
  fbclid?: string | null;
  msclkid?: string | null;
  leadSource?: string | null;
  formSource?: string | null;
  attributionMethod?: string | null;
  conversionPage?: string | null;
  landingPage?: string | null;
};

export type NormalizedAttribution = {
  channel: AttributionChannel;
  displayLabel: string;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  term: string | null;
  content: string | null;
  gclid: string | null;
  gbraid: string | null;
  wbraid: string | null;
  fbc: string | null;
  fbp: string | null;
  metaLeadId: string | null;
  userAgent: string | null;
  fbclid: string | null;
  msclkid: string | null;
  trackingSource: string | null;
};

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function lower(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/**
 * Map free-form UTMs / tracking labels / LSA match into a stable channel + display label.
 */
export function normalizeAttribution(input: AttributionInput): NormalizedAttribution {
  const source = clean(input.source);
  const medium = clean(input.medium);
  const campaign = clean(input.campaign);
  const term = clean(input.term);
  const content = clean(input.content);
  const trackingSource = clean(input.trackingSource);
  const gclid = clean(input.gclid);
  const gbraid = clean(input.gbraid);
  const wbraid = clean(input.wbraid);
  const fbc = clean(input.fbc);
  const fbp = clean(input.fbp);
  const metaLeadId = clean(input.metaLeadId);
  const userAgent = clean(input.userAgent);
  const fbclid = clean(input.fbclid);
  const msclkid = clean(input.msclkid);
  const bucket = websiteSource(input.sourceBucket, source, input.referrer, medium);
  const method = lower(input.attributionMethod);
  const tracking = lower(trackingSource);
  const leadSource = lower(input.leadSource ?? input.formSource);
  const conversionPage = lower(input.conversionPage ?? input.landingPage);
  const sourceValue = lower(source);
  const hasMetaSource = /facebook|instagram|meta/.test(sourceValue);
  const hasPaidMedium = /cpc|ppc|paid/.test(lower(medium));

  let channel: AttributionChannel = "unknown";

  if (
    method === "lsa_caller_match" ||
    tracking.includes("lsa") ||
    tracking === "google lsa" ||
    leadSource.includes("lsa") ||
    leadSource === "google lsa"
  ) {
    channel = "google_lsa";
  } else if (
    gclid ||
    gbraid ||
    wbraid ||
    bucket === "google_ads" ||
    tracking.includes("google ads") ||
    tracking.includes("google ppc") ||
    leadSource.includes("ppc") ||
    leadSource.includes("google-ppc") ||
    leadSource.includes("google ads") ||
    conversionPage.includes("ppc-sprinkler")
  ) {
    channel = "google_ads";
  } else if (
    metaLeadId ||
    bucket === "meta_ads" ||
    bucket === "facebook_ads" ||
    (hasMetaSource && hasPaidMedium) ||
    tracking.includes("meta ads") ||
    tracking.includes("facebook ads") ||
    tracking.includes("instagram ads")
  ) {
    channel = "meta_ads";
  } else if (
    fbclid ||
    fbc ||
    bucket === "meta" ||
    bucket === "facebook" ||
    bucket === "instagram" ||
    hasMetaSource ||
    tracking.includes("meta") ||
    tracking.includes("facebook") ||
    tracking.includes("instagram")
  ) {
    channel = "meta";
  } else if (bucket === "gbp") {
    channel = "gbp";
  } else if (bucket === "chatgpt" || bucket === "gemini") {
    channel = "referral";
  } else if (bucket === "google_organic" || (lower(medium) === "organic" && lower(source).includes("google"))) {
    channel = "organic";
  } else if (leadSource === "referral" || bucket === "referral" || lower(medium) === "referral") {
    channel = "referral";
  } else if (
    tracking.includes("gbp") ||
    tracking.includes("google business") ||
    leadSource.includes("gbp") ||
    leadSource.includes("google business")
  ) {
    channel = "gbp";
  } else if (bucket === "other_paid" || msclkid || lower(medium).includes("cpc") || lower(medium).includes("ppc") || lower(medium) === "paid") {
    channel = "other_paid";
  } else if (bucket === "direct" || (!source && !medium && !trackingSource && !gclid && !gbraid && !wbraid && !fbclid && !fbc)) {
    channel = bucket === "direct" || (!source && !trackingSource) ? "direct" : "unknown";
  } else if (bucket === "referral") {
    channel = "referral";
  } else if (source || medium || trackingSource) {
    channel = "unknown";
  }

  // Refine direct vs unknown when we only have form source with no UTMs
  if (channel === "unknown" && (leadSource || trackingSource)) {
    if (["contact", "website", "pricing-quote", "commercial-bid", "maintenance-signup", "christmas-gift-card"].includes(leadSource)) {
      channel = "direct";
    }
  }

  const displayLabel =
    trackingSource ||
    (channel === "referral" && bucket === "chatgpt" ? "ChatGPT" : null) ||
    (channel === "referral" && bucket === "gemini" ? "Gemini" : null) ||
    campaign ||
    (channel === "google_lsa"
      ? "Google LSA"
      : channel === "google_ads"
        ? source || "Google Ads"
        : channel === "meta_ads"
          ? source || "Meta Ads"
          : channel === "meta"
            ? source || "Meta"
          : channel === "organic"
            ? "Organic Search"
            : channel === "referral"
              ? "Referral"
              : channel === "gbp"
                ? "Google Business Profile"
                : channel === "direct"
                  ? clean(input.formSource) || clean(input.leadSource) || "Direct"
                  : source || clean(input.formSource) || clean(input.leadSource) || "Unknown");

  return {
    channel,
    displayLabel,
    source,
    medium,
    campaign,
    term,
    content,
    gclid,
    gbraid,
    wbraid,
    fbc,
    fbp,
    metaLeadId,
    userAgent,
    fbclid,
    msclkid,
    trackingSource,
  };
}

export function isPaidChannel(channel: string | null | undefined): boolean {
  return PAID_ATTRIBUTION_CHANNELS.includes((channel ?? "") as AttributionChannel);
}

export function attributionChannelLabel(channel: string | null | undefined): string {
  switch (channel) {
    case "google_ads":
      return "Google Ads";
    case "google_lsa":
      return "Google LSA";
    case "meta_ads":
      return "Meta Ads";
    case "meta":
      return "Meta";
    case "organic":
      return "Organic";
    case "direct":
      return "Direct";
    case "referral":
      return "Referral";
    case "gbp":
      return "Google Business Profile";
    case "other_paid":
      return "Other paid";
    default:
      return "Unknown";
  }
}

/** Structured first-touch fields shared by Lead and Customer (excludes display label). */
export function firstTouchStructuredData(
  normalized: NormalizedAttribution,
  method: AttributionFirstTouchMethod,
  occurredAt: Date = new Date()
) {
  return {
    attributionChannel: normalized.channel,
    attributionSource: normalized.source,
    attributionMedium: normalized.medium,
    attributionCampaign: normalized.campaign,
    attributionTerm: normalized.term,
    attributionContent: normalized.content,
    gclid: normalized.gclid,
    gbraid: normalized.gbraid,
    wbraid: normalized.wbraid,
    fbc: normalized.fbc,
    fbp: normalized.fbp,
    metaLeadId: normalized.metaLeadId,
    userAgent: normalized.userAgent,
    fbclid: normalized.fbclid,
    msclkid: normalized.msclkid,
    firstTouchAt: occurredAt,
    firstTouchMethod: method,
  };
}

/** Customer update including display `leadSource`. */
export function firstTouchCustomerData(
  normalized: NormalizedAttribution,
  method: AttributionFirstTouchMethod,
  occurredAt: Date = new Date()
): Prisma.CustomerUpdateInput {
  return {
    ...firstTouchStructuredData(normalized, method, occurredAt),
    leadSource: normalized.displayLabel,
  };
}

/** Lead update — keeps existing form `source` when present; otherwise sets display from attribution. */
export function firstTouchLeadData(
  normalized: NormalizedAttribution,
  method: AttributionFirstTouchMethod,
  occurredAt: Date = new Date(),
  existingSource?: string | null
): Prisma.LeadUpdateInput {
  return {
    ...firstTouchStructuredData(normalized, method, occurredAt),
    ...(existingSource
      ? {}
      : { source: normalized.displayLabel }),
  };
}

export function parseAttributionFromMetadata(metadata: unknown): AttributionInput {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }
  const meta = metadata as Record<string, unknown>;
  const nested =
    meta.attribution && typeof meta.attribution === "object" && !Array.isArray(meta.attribution)
      ? (meta.attribution as Record<string, unknown>)
      : meta;

  const str = (key: string) =>
    typeof nested[key] === "string"
      ? (nested[key] as string)
      : typeof meta[key] === "string"
        ? (meta[key] as string)
        : null;

  return {
    source: str("source") ?? str("utm_source"),
    medium: str("medium") ?? str("utm_medium"),
    campaign: str("campaign") ?? str("utm_campaign"),
    term: str("term") ?? str("utm_term"),
    content: str("content") ?? str("utm_content"),
    ...(str("referrer") ? { referrer: str("referrer") } : {}),
    sourceBucket: str("sourceBucket") ?? str("source_bucket"),
    gclid: str("gclid"),
    gbraid: str("gbraid"),
    wbraid: str("wbraid"),
    fbc: str("fbc"),
    fbp: str("fbp"),
    metaLeadId:
      str("facebook_lead_id") ??
      str("facebookLeadId") ??
      str("meta_lead_id") ??
      str("leadgen_id"),
    userAgent: str("user_agent") ?? str("userAgent"),
    fbclid: str("fbclid"),
    msclkid: str("msclkid"),
    trackingSource: str("trackingSource") ?? str("tracking_source"),
    conversionPage:
      str("conversionPage") ??
      str("conversion_page") ??
      (typeof meta.conversion_page === "string" ? meta.conversion_page : null),
    landingPage:
      str("landingPage") ??
      str("landing_page") ??
      (typeof nested.landingPage === "string" ? nested.landingPage : null),
  };
}
