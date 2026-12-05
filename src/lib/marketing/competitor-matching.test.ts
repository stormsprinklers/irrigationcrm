import assert from "node:assert/strict";
import test from "node:test";
import {
  businessNameSimilarity,
  findCompetitorLocations,
  normalizeBusinessDomain,
  rankCompetitorCandidates,
} from "@/lib/marketing/competitor-matching";

test("matches an expanded GBP name entered with a shorter brand name", () => {
  const score = businessNameSimilarity(
    "Green Valley Landscaping",
    "Green Valley Landscaping and Sprinkler Repair"
  );
  assert.ok(score >= 0.88);
});

test("normalizes competitor website domains", () => {
  assert.equal(
    normalizeBusinessDomain("https://www.PureIrrigationUtah.com/services"),
    "pureirrigationutah.com"
  );
});

test("prefers an exact website domain over a similarly named Maps result", () => {
  const matches = rankCompetitorCandidates(
    [
      {
        title: "Pure Irrigation Services",
        place_id: "wrong",
        domain: "other-irrigation.com",
        rank_group: 1,
      },
      {
        title: "Pure Irrigation Sprinkler Repair",
        place_id: "correct",
        url: "https://pureirrigationutah.com/",
        rank_group: 3,
      },
    ],
    { name: "Pure Irrigation Sprinkler Repair", domain: "pureirrigationutah.com" }
  );
  assert.equal(matches[0]?.item.place_id, "correct");
  assert.equal(matches[0]?.domainMatch, true);
});

test("rejects unrelated Maps listings even when they rank first", () => {
  const matches = rankCompetitorCandidates(
    [{ title: "Wasatch Lawn Pros", place_id: "unrelated", rank_group: 1 }],
    { name: "Pure Irrigation Sprinkler Repair" }
  );
  assert.deepEqual(matches, []);
});

test("keeps distinct branches, deduplicates shared IDs, and rejects a different domain", () => {
  const name = "Pure Irrigation";
  const domain = "example.com";
  const found = findCompetitorLocations([
    { title: name, place_id: "north", cid: "101", domain },
    { title: name, cid: "101", domain },
    { title: `${name} South`, place_id: "south" },
    { title: name, place_id: "unrelated", domain: "other.example" },
  ], { name, domain });
  assert.deepEqual(found.map((item) => item.place_id), ["north", "south"]);
});
