import test from "node:test";
import assert from "node:assert/strict";
import { AttributionFirstTouchMethod } from "@prisma/client";
import {
  firstTouchStructuredData,
  normalizeAttribution,
  parseAttributionFromMetadata,
} from "./normalize";

test("recognizes AI and profile referrals without overriding paid clicks", () => {
  assert.equal(normalizeAttribution({ source: "chatgpt.com", sourceBucket: "referral" }).displayLabel, "ChatGPT");
  assert.equal(normalizeAttribution({ sourceBucket: "google_organic", referrer: "https://gemini.google.com/" }).displayLabel, "Gemini");
  assert.equal(normalizeAttribution({ source: "gbp" }).channel, "gbp");
  assert.equal(normalizeAttribution({ sourceBucket: "chatgpt", gclid: "ad" }).channel, "google_ads");
});

test("parses website tracking fields from nested form metadata", () => {
  const parsed = parseAttributionFromMetadata({
    attribution: {
      gclid: "google-click",
      gbraid: "google-braid",
      wbraid: "web-braid",
      fbc: "facebook-click",
      fbp: "facebook-browser",
      facebook_lead_id: "1485075230355177",
      user_agent: "Test Browser",
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "holiday-lights",
      utm_content: "hero-form",
      utm_term: "christmas lights",
    },
  });

  assert.deepEqual(parsed, {
    source: "google",
    medium: "cpc",
    campaign: "holiday-lights",
    term: "christmas lights",
    content: "hero-form",
    sourceBucket: null,
    gclid: "google-click",
    gbraid: "google-braid",
    wbraid: "web-braid",
    fbc: "facebook-click",
    fbp: "facebook-browser",
    metaLeadId: "1485075230355177",
    userAgent: "Test Browser",
    fbclid: null,
    msclkid: null,
    trackingSource: null,
    conversionPage: null,
    landingPage: null,
  });
});

test("keeps every customer tracking value in structured first-touch data", () => {
  const normalized = normalizeAttribution({
    source: "google",
    medium: "cpc",
    campaign: "holiday-lights",
    term: "christmas lights",
    content: "hero-form",
    gclid: "google-click",
    gbraid: "google-braid",
    wbraid: "web-braid",
    fbc: "facebook-click",
    fbp: "facebook-browser",
    metaLeadId: "1485075230355177",
    userAgent: "Test Browser",
  });
  const occurredAt = new Date("2026-10-21T12:00:00.000Z");
  const data = firstTouchStructuredData(
    normalized,
    AttributionFirstTouchMethod.FORM,
    occurredAt
  );

  assert.equal(data.attributionChannel, "google_ads");
  assert.equal(data.gclid, "google-click");
  assert.equal(data.gbraid, "google-braid");
  assert.equal(data.wbraid, "web-braid");
  assert.equal(data.fbc, "facebook-click");
  assert.equal(data.fbp, "facebook-browser");
  assert.equal(data.metaLeadId, "1485075230355177");
  assert.equal(data.userAgent, "Test Browser");
  assert.equal(data.firstTouchAt, occurredAt);
});

test("classifies the Christmas gift card quote as a direct website form", () => {
  const normalized = normalizeAttribution({
    formSource: "christmas-gift-card",
    leadSource: "christmas-gift-card",
  });

  assert.equal(normalized.channel, "direct");
  assert.equal(normalized.displayLabel, "christmas-gift-card");
});
