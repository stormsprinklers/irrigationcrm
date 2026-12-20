import { agentBookingReport } from "./agent-bookings";
import type { Prisma } from "@prisma/client";
import { parseAttributionFromMetadata } from "../attribution/normalize";
import { websiteSource } from "../attribution/website-source";
import { prisma } from "@/lib/prisma";

type EventRow = {
  eventType: string;
  pagePath: string | null;
  metadata: Prisma.JsonValue;
  sessionId: string | null;
  occurredAt?: Date;
};

function metaString(metadata: Prisma.JsonValue, key: string) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const value = (metadata as Record<string, unknown>)[key];
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function metaNumber(metadata: Prisma.JsonValue, key: string) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const value = Number((metadata as Record<string, unknown>)[key]);
  return Number.isFinite(value) ? value : null;
}

const VISIT_GAP_MS = 30 * 60_000;
type VisitEvent = EventRow & {
  startsVisit: boolean;
  visitSource: string;
  visitPath?: string;
  campaignSource?: string | null;
  campaign?: string | null;
};

function eventSource(metadata: Prisma.JsonValue) {
  const attr = parseAttributionFromMetadata(metadata);
  return websiteSource(attr.sourceBucket, metaString(metadata, "utm_source") ?? attr.source,
    attr.referrer, attr.medium);
}

// ss_sid is a year-long browser ID. Establish visits before slicing into UTC days.
// In older rows the same tap could be sent by both the browser and the redirect.
function attributeVisits(events: EventRow[]): VisitEvent[] {
  const visits = new Map<string, { last: number; source: string; path: string }>();
  const clicks = new Map<string, { at: number; redirect: boolean }>();
  const result: VisitEvent[] = [];
  for (const event of events) {
    if (event.eventType === "VISITOR_HEARTBEAT") continue;
    const { sessionId: id, metadata, eventType } = event;
    const time = event.occurredAt?.getTime() ?? 0;
    if (id && time && (eventType === "TEL_CLICK" || eventType === "SMS_CLICK")) {
      const key = JSON.stringify([id, eventType, event.pagePath]);
      const redirect = metaString(metadata, "track_method") === "server_redirect";
      const previous = clicks.get(key);
      if (previous && previous.redirect !== redirect && time - previous.at <= 2000) {
        clicks.delete(key);
        continue;
      }
      clicks.set(key, { at: time, redirect });
    }
    const nested = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata.attribution : null;
    const tag = metaString(metadata, "visit_id") ?? metaString(nested ?? null, "visitId");
    const key = tag ? JSON.stringify([id, tag]) : id;
    const landing = tag ? (metaString(metadata, "landing_page") ?? metaString(nested ?? null, "landingPage"))?.split(/[?#]/)[0] : null;
    let visit = key ? visits.get(key) : undefined;
    if (visit && time - visit.last >= VISIT_GAP_MS) visit = undefined;
    const startsVisit = eventType === "PAGE_VIEW" && !visit && !!id && !id.startsWith("anon-");
    const pageSource = metaString(metadata, "page_source");
    if (startsVisit && id && key) {
      visit = { last: time, source: pageSource ?? eventSource(metadata), path: landing || event.pagePath || "/" };
      visits.set(key, visit);
      visits.set(id, visit); // Untagged server redirects follow the most recent page view.
    }
    if (visit) visit.last = time;
    result.push({
      ...event, startsVisit, visitSource: visit?.source ?? eventSource(metadata), visitPath: visit?.path ?? landing ?? undefined,
      campaignSource: metaString(metadata, pageSource ? "page_utm_source" : "utm_source"),
      campaign: metaString(metadata, pageSource ? "page_utm_campaign" : "utm_campaign"),
    });
  }
  return result;
}

function isHomePath(pagePath: string | null) {
  return pagePath === "/" || pagePath === "";
}

export async function getWebsiteAnalyticsReport(
  companyId: string,
  params: { from: Date; to: Date }
) {
  const events = await prisma.marketingEvent.findMany({
    where: {
      companyId,
      source: "WEBSITE",
      eventType: { not: "VISITOR_HEARTBEAT" },
      occurredAt: { gte: new Date(params.from.getTime() - VISIT_GAP_MS), lte: params.to },
    },
    select: {
      externalId: true,
      eventType: true,
      pagePath: true,
      metadata: true,
      sessionId: true,
      occurredAt: true,
    },
    orderBy: { occurredAt: "asc" },
  });

  const rows = attributeVisits(events).filter(row => row.occurredAt! >= params.from);
  const byType = new Map<string, number>();
  for (const row of rows) byType.set(row.eventType, (byType.get(row.eventType) ?? 0) + 1);
  const agentBookings = await agentBookingReport(companyId, events.filter(e=>e.occurredAt >= params.from));
  return { ...summarizeRows(rows), agentBookings, byType: Array.from(byType, ([eventType, count]) => ({ eventType, count })), daily: dailyRows(rows, params) };
}

export function summarizeWebsiteTimeline(events: EventRow[], params: { from: Date; to: Date }) {
  return dailyRows(attributeVisits(events), params);
}

function dailyRows(events: VisitEvent[], params: { from: Date; to: Date }) {
  const byDate = new Map<string, VisitEvent[]>();
  const day = new Date(params.from);
  day.setUTCHours(0, 0, 0, 0);
  while (day <= params.to) {
    byDate.set(day.toISOString().slice(0, 10), []);
    day.setUTCDate(day.getUTCDate() + 1);
  }
  for (const event of events) {
    if (event.occurredAt && event.occurredAt >= params.from && event.occurredAt <= params.to) byDate.get(event.occurredAt.toISOString().slice(0, 10))?.push(event);
  }
  return [...byDate].map(([date, rows]) => ({ date, ...summarizeRows(rows) }));
}

export function summarizeWebsiteEvents(events: EventRow[]) {
  return summarizeRows(attributeVisits(events));
}

function summarizeRows(events: VisitEvent[]) {
  const assistants = ["chatgpt", "gemini"].map(source => ({
    source, visits: 0, careers: 0, serviceVisits: 0, actions: 0, bookings: 0,
  }));
  const aiPages = new Map<string, number>();
  const pageViews = new Map<string, number>();
  const performance = new Map<string, { path: string; visits: number; calls: number; texts: number; forms: number; bookings: number }>();
  const landingPages = new Map<string, number>();
  const utmSources = new Map<string, number>();
  const utmCampaigns = new Map<string, number>();
  const sourceBuckets = new Map<string, number>();
  const visitors = new Set<string>();

  let homepageScroll50 = 0;
  let homepageScroll90 = 0;
  let homepageDwellSamples = 0;
  let homepageDwellTotalSeconds = 0;
  const dwellByPageView = new Map<string, number>();
  let unmatchedPhone = 0;
  let unmatchedSms = 0;
  let phoneClicks = 0;
  let smsClicks = 0;
  let formSubmits = 0;
  let bookingCompleted = 0;
  let organicConversions = 0;
  let pricingCompleted = 0;

  const conversionTypes = new Set([
    "TEL_CLICK",
    "SMS_CLICK",
    "FORM_SUBMIT",
    "BOOKING_COMPLETED",
    "PRICING_COMPLETED",
  ]);

  for (const event of events) {
    if (event.eventType === "PAGE_VIEW" && event.sessionId && !event.sessionId.startsWith("anon-")) {
      visitors.add(event.sessionId);
    }
    if (!event.visitPath && event.eventType === "TEL_CLICK") {
      unmatchedPhone++;
      continue;
    }
    if (!event.visitPath && event.eventType === "SMS_CLICK") {
      unmatchedSms++;
      continue;
    }
    const path = event.pagePath ?? "/";
    if (event.visitPath && (event.startsVisit || conversionTypes.has(event.eventType))) {
      const path = event.visitPath;
      const row = performance.get(path) ?? { path, visits: 0, calls: 0, texts: 0, forms: 0, bookings: 0 };
      if (event.startsVisit) row.visits++;
      if (event.eventType === "TEL_CLICK") row.calls++;
      if (event.eventType === "SMS_CLICK") row.texts++;
      if (event.eventType === "FORM_SUBMIT") row.forms++;
      if (event.eventType === "BOOKING_COMPLETED") row.bookings++;
      performance.set(path, row);
    }
    const assistant = assistants.find(row => row.source === event.visitSource);

    if (event.eventType === "PAGE_VIEW") {
      pageViews.set(path, (pageViews.get(path) ?? 0) + 1);
      if (event.startsVisit) {
        const path = event.visitPath ?? event.pagePath ?? "/";
        if (assistant) {
          assistant.visits++;
          if (/^\/careers(\/|$)/.test(path)) assistant.careers++;
          if (/^\/(sprinkler-|irrigation-|backflow-|emergency-|services|drip-irrigation|commercial-irrigation|stop-and-waste-valve-repair)/.test(path)) assistant.serviceVisits++;
          aiPages.set(path, (aiPages.get(path) ?? 0) + 1);
        }
        landingPages.set(path, (landingPages.get(path) ?? 0) + 1);
      }
    }

    if (event.eventType === "SCROLL_DEPTH_50" && isHomePath(path)) homepageScroll50 += 1;
    if (event.eventType === "SCROLL_DEPTH_90" && isHomePath(path)) homepageScroll90 += 1;

    if (event.eventType === "TIME_ON_PAGE" && isHomePath(path)) {
      const seconds = metaNumber(event.metadata, "seconds");
      if (seconds != null && seconds >= 0) {
        const pageViewId = metaString(event.metadata, "page_view_id");
        if (pageViewId) {
          const key = `${event.sessionId ?? "anon"}:${pageViewId}`;
          dwellByPageView.set(key, Math.max(dwellByPageView.get(key) ?? 0, seconds));
        } else {
          // Historical events have one sample per page view and no page_view_id.
          homepageDwellSamples += 1;
          homepageDwellTotalSeconds += seconds;
        }
      }
    }

    if (event.eventType === "TEL_CLICK") phoneClicks += 1;
    if (event.eventType === "SMS_CLICK") smsClicks += 1;
    if (event.eventType === "FORM_SUBMIT") formSubmits += 1;
    if (event.eventType === "BOOKING_COMPLETED") bookingCompleted += 1;

    if (event.eventType === "PRICING_COMPLETED") pricingCompleted++;
    if (conversionTypes.has(event.eventType)) {
      if (event.visitSource === "google_organic") organicConversions++;
      if (assistant && event.visitPath) {
        assistant.actions++;
        if (event.eventType === "BOOKING_COMPLETED") assistant.bookings++;
      }
    }

    if (event.startsVisit) {
      const { campaignSource: utmSource, campaign: utmCampaign, visitSource: sourceBucket } = event;
      if (utmSource) utmSources.set(utmSource, (utmSources.get(utmSource) ?? 0) + 1);
      if (utmCampaign) utmCampaigns.set(utmCampaign, (utmCampaigns.get(utmCampaign) ?? 0) + 1);
      if (sourceBucket) sourceBuckets.set(sourceBucket, (sourceBuckets.get(sourceBucket) ?? 0) + 1);
    }
  }

  const sortEntries = (map: Map<string, number>, limit = 10) =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([label, count]) => ({ label, count }));

  const totalPageViews = [...pageViews.values()].reduce((sum, n) => sum + n, 0);
  const totalSessions = [...landingPages.values()].reduce((sum, n) => sum + n, 0);
  homepageDwellSamples += dwellByPageView.size;
  homepageDwellTotalSeconds += [...dwellByPageView.values()].reduce((sum, seconds) => sum + seconds, 0);

  return {
    totalEvents: events.length,
    totalVisitors: visitors.size,
    totalPageViews,
    totalSessions,
    homepage: {
      scroll50: homepageScroll50,
      scroll90: homepageScroll90,
      avgDwellSeconds:
        homepageDwellSamples > 0
          ? Math.round(homepageDwellTotalSeconds / homepageDwellSamples)
          : null,
      dwellSamples: homepageDwellSamples,
    },
    unmatchedClicks: { phone: unmatchedPhone, sms: unmatchedSms },
    conversions: {
      phoneClicks,
      smsClicks,
      formSubmits,
      bookingCompleted,
      organicConversions,
      pricingCompleted,
      total: phoneClicks + smsClicks + formSubmits + bookingCompleted + pricingCompleted,
    },
    topPages: sortEntries(pageViews),
    landingPagePerformance: [...performance.values()].sort((a,b) => b.visits - a.visits),
    topLandingPages: sortEntries(landingPages),
    topUtmSources: sortEntries(utmSources),
    topUtmCampaigns: sortEntries(utmCampaigns),
    topSourceBuckets: sortEntries(sourceBuckets, sourceBuckets.size),
    assistants,
    aiLandingPages: sortEntries(aiPages),
  };
}
