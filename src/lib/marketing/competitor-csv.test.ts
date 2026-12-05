import assert from "node:assert/strict";
import test from "node:test";
import { buildCompetitorCsv } from "./competitor-csv";

test("exports full records for every competitor and keeps saved history", () => {
  const reviewText = 'Fixed it, then said "thanks".\nGreat work.';
  const csv = buildCompetitorCsv([
    {
      id: "competitor-1",
      name: "Sprinkler Repair, Inc.",
      domain: "example.com",
      profiles: [
        {
          id: "profile-1",
          title: "North office",
          snapshots: [
            { id: "profile-new", rawJson: { work_hours: { monday: "8am–5pm" } } },
            { id: "profile-old", description: "Old description" },
          ],
          services: Array.from({ length: 31 }, (_, i) => ({ id: `service-${i + 1}`, price: "$45" })),
          reviews: [{ id: "review-1", reviewText }],
        },
        { id: "profile-2", title: "South office", snapshots: [], services: [], reviews: [] },
      ],
      auditSnapshots: [
        {
          id: "audit-1",
          websiteJson: {
            sections: [{ name: "Repairs", pages: 151 }],
            topPages: Array.from({ length: 151 }, (_, i) => `https://example.com/page-${i + 1}`),
          },
          organicJson: [{ type: "local_pack", items: [{ title: "Nested result", rank_absolute: 2 }] }],
          reviewMetrics: { reviews90Days: 42, reviewDetails: [{ owner_answer: "Thanks!" }] },
        },
        { id: "audit-older", status: "PARTIAL", errorMessage: "Source unavailable" },
      ],
      backlinkSnapshots: [{
        id: "backlink-1",
        referringIps: 20,
        rawJson: { sampleBacklinks: [{ url_from: "https://source.example/a", anchor: "Sprinkler repair" }] },
      }],
    },
    { id: "competitor-2", name: "=untrusted()", domain: null, profiles: [], auditSnapshots: [], backlinkSnapshots: [] },
  ]);
  assert.ok(csv.startsWith("\uFEFFcompetitor_id,competitor_name,"));
  assert.match(csv, /"gbp_location","profile-2","competitor-1"/);
  assert.match(csv, /"gbp_snapshot","profile-old","profile-1"/);
  assert.match(csv, /"gbp_service","service-31","profile-1"/);
  assert.ok(csv.includes(JSON.stringify(reviewText).replaceAll('"', '""')));
  assert.match(csv, /"website_section","audit-1:website_section:1","audit-1"/);
  assert.match(csv, /"https:\/\/example\.com\/page-151"/);
  assert.match(csv, /"organic_result".*Nested result/);
  assert.match(csv, /"review_metrics".*reviews90Days/);
  assert.match(csv, /"review_source_result".*owner_answer/);
  assert.match(csv, /"audit","audit-older".*Source unavailable/);
  assert.match(csv, /"backlink_summary".*referringIps/);
  assert.match(csv, /"backlink_source".*https:\/\/source\.example\/a/);
  assert.match(csv, /"competitor-2","'=untrusted\(\)","","competitor"/);
});
