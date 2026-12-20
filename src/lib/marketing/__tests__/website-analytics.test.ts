import test from "node:test";
import assert from "node:assert/strict";
import { summarizeWebsiteEvents, summarizeWebsiteTimeline } from "../website-analytics";

const event = (sessionId: string, date: string, eventType = "PAGE_VIEW") => ({ sessionId, occurredAt: new Date(date), eventType, pagePath: "/", metadata: { source_bucket: "google_organic" } });
test("deduplicates browser totals and counts sources by visit, excluding heartbeats", () => {
  const out = summarizeWebsiteEvents([event("a", "2026-09-01"), event("a", "2026-09-01"), event("a", "2026-09-01", "TEL_CLICK"), event("b", "2026-09-01", "VISITOR_HEARTBEAT")]);
  assert.equal(out.totalVisitors, 1);
  assert.equal(out.totalPageViews, 2);
  assert.equal(out.totalEvents, 3);
  assert.equal(out.conversions.organicConversions, 1);
  assert.equal(out.topSourceBuckets[0].count, 1);
});
test("daily series includes empty dates and deduplicates visitors independently per day", () => {
  const events = [event("a", "2026-09-01"), event("a", "2026-09-03"), event("a", "2026-09-03")];
  const daily = summarizeWebsiteTimeline(events, { from: new Date("2026-09-01"), to: new Date("2026-09-03T23:59:59Z") });
  assert.deepEqual(daily.map((d) => d.totalVisitors), [1,0,1]);
  assert.equal(summarizeWebsiteEvents(events).totalVisitors, 1);
  assert.equal(daily[1].homepage.avgDwellSeconds, null);
});

test("classifies historical referrals, deduplicates paired redirect clicks and attributes bookings", () => {
  const e = event("a", "2026-09-01T10:00:00Z");
  const result = summarizeWebsiteEvents([
    { ...e, pagePath: "/sprinkler-repair", metadata: { source_bucket: "referral", utm_source: "chatgpt.com" } },
    { ...e, eventType: "TEL_CLICK" },
    { ...e, eventType: "TEL_CLICK", metadata: { track_method: "server_redirect" } },
    { ...e, eventType: "BOOKING_COMPLETED", metadata: {} },
    { ...event("a", "2026-09-01T10:30:00Z"), pagePath: "/careers", metadata: { source_bucket: "google_organic", referrer: "https://gemini.google.com/" } },
    { ...event("a", "2026-09-01T10:31:00Z", "PRICING_COMPLETED"), metadata: {} },
  ]);
  assert.equal(result.totalSessions, 2);
  assert.equal(result.totalVisitors, 1);
  assert.equal(result.conversions.phoneClicks, 1);
  assert.equal(result.conversions.organicConversions, 0);
  assert.equal(result.conversions.total, 3);
  assert.deepEqual(result.assistants.map(a => [a.visits, a.serviceVisits, a.careers, a.actions, a.bookings]), [[1,1,0,2,1], [1,0,1,1,0]]);
});

test("new visit data outranks browser origin and persists across midnight", () => {
  const events = [
    { ...event("a", "2026-09-01T23:59:00Z"), metadata: { page_source: "gbp", source_bucket: "google_organic", utm_source: "google" } },
    event("a", "2026-09-02T00:03:00Z"),
    event("a", "2026-09-02T00:04:00Z", "SMS_CLICK"),
  ];
  const days = summarizeWebsiteTimeline(events, { from: new Date("2026-09-01"), to: new Date("2026-09-02T23:59:59Z") });
  assert.deepEqual(days.map(x => x.totalSessions), [1, 0]);
  assert.equal(days[0].topUtmSources.length, 0);
  assert.equal(days[0].topSourceBuckets[0].label, "gbp");
  assert.equal(days[1].conversions.organicConversions, 0);
});

test("isolates unmatched redirects and never treats a generated anonymous ID as a visitor", () => {
  const out = summarizeWebsiteEvents([
    event("anon-phone", "2026-12-01", "TEL_CLICK"),
    event("anon-sms", "2026-12-01", "SMS_CLICK"),
    event("a", "2026-12-01"),
    event("a", "2026-12-02", "TEL_CLICK"),
  ]);
  assert.deepEqual(out.unmatchedClicks, { phone: 2, sms: 1 });
  assert.equal(out.totalVisitors, 1);
  assert.equal(out.conversions.total, 0);
  assert.equal(out.conversions.organicConversions, 0);
});

test("dwell time uses the latest snapshot from each page visit", () => {
  const visits = [
    { ...event("a", "2026-09-01", "TIME_ON_PAGE"), metadata: { seconds: 10, page_view_id: "first" } },
    { ...event("a", "2026-09-01", "TIME_ON_PAGE"), metadata: { seconds: 42, page_view_id: "first" } },
    { ...event("b", "2026-09-01", "TIME_ON_PAGE"), metadata: { seconds: 20, page_view_id: "second" } },
  ];
  const result = summarizeWebsiteEvents(visits);
  assert.equal(result.homepage.dwellSamples, 2);
  assert.equal(result.homepage.avgDwellSeconds, 31);
});

test("attributes a later booking to the tagged entry even with missing first hit and a second campaign", () => {
  const e = event("visitor", "2026-09-01");
  const a = {visit_id:"one", landing_page:"/orem", source_bucket:"google_ads"};
  const b = {visit_id:"two", landing_page:"/provo", source_bucket:"gbp"};
  const report = summarizeWebsiteEvents([
    {...e, pagePath:"/pricing", metadata:a},
    {...e, pagePath:"/contact", metadata:b},
    {...e, pagePath:"/confirm", metadata:a, eventType:"BOOKING_COMPLETED"},
    {...e, metadata:{attribution:{visitId:"one",landingPage:"/orem"}}, eventType:"FORM_SUBMIT"}
  ]);
  assert.equal(report.totalSessions, 2);
  assert.equal(report.landingPagePerformance.find(r => r.path === "/orem")?.bookings, 1);
  assert.equal(report.landingPagePerformance.find(r => r.path === "/orem")?.forms, 1);
});
