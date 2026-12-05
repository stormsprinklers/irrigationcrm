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
            { id: "profile-new", rawJson: { work_time: { work_hours: { monday: "8am–5pm" } } } },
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
            pageAnalysis: [{ url: "https://example.com/page-151", title: "Analyzed page", h1Count: 1 }],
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
  ], {
    points: [{ id: "point-1", latitude: 40.39, longitude: -111.85 }, { id: "unscanned", hasRecordedRankings: false }],
    runs: [{ id: "run-1", keyword: "sprinkler repair", surface: "MAPS" }],
    rankings: [{
      id: "rank-1", competitorId: "competitor-1", businessName: "North office",
      rankGroup: 2, rankAbsolute: 3,
      point: { id: "point-1", latitude: 40.39, longitude: -111.85 },
      run: { id: "run-1", keyword: "sprinkler repair", surface: "MAPS" },
    }],
  });
  assert.ok(csv.startsWith("\uFEFFcompetitor_id,competitor_name,"));
  assert.match(csv, /"gbp_location","profile-2","competitor-1"/);
  assert.match(csv, /"gbp_snapshot","profile-old","profile-1"/);
  assert.match(csv, /"gbp_snapshot","profile-new".*""workHours"":\{""monday"":""8am–5pm""\}/);
  assert.match(csv, /"gbp_service","service-31","profile-1"/);
  assert.ok(csv.includes(JSON.stringify(reviewText).replaceAll('"', '""')));
  assert.match(csv, /"website_section","audit-1:website_section:1","audit-1"/);
  assert.match(csv, /"https:\/\/example\.com\/page-151".*""analysisStatus"":""ANALYZED""/);
  assert.match(csv, /"organic_result".*Nested result/);
  assert.match(csv, /"review_metrics".*reviews90Days/);
  assert.match(csv, /"review_source_result".*owner_answer/);
  assert.match(csv, /"audit","audit-older".*Source unavailable/);
  assert.match(csv, /"backlink_summary".*referringIps/);
  assert.match(csv, /"backlink_source".*https:\/\/source\.example\/a/);
  assert.match(csv, /"competitor-2","'=untrusted\(\)","","competitor"/);
  assert.match(csv, /"geo_grid_point","unscanned".*hasRecordedRankings/);
  assert.match(csv, /"geo_ranking","rank-1".*"run-1","point-1","sprinkler repair","MAPS","40.39","-111.85","2","3"/);
});
