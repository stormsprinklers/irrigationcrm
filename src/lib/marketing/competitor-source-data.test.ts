import assert from "node:assert/strict";
import test from "node:test";
import { businessHours, normalizeOrganicResult, sourceObject } from "./competitor-source-data";

test("recovers nested Google Business Profile hours", () => {
  const hours = { timetable: { monday: [{ open: { hour: 8 }, close: { hour: 17 } }] } };
  assert.deepEqual(businessHours({ work_time: { work_hours: hours } }), hours);
});

test("extracts direct destinations through nested results and preserves opaque redirects for repair", () => {
  const pending = new Set<string>();
  const opaque = "https://google.com/goto?url=opaque";
  const direct = "https://google.com/url?url=https%3A%2F%2Fexample.com%2Fsprinklers";
  const normalized = sourceObject(normalizeOrganicResult({ url: direct, links: [{ url: opaque }] }, { pending }));
  assert.equal(normalized.url, "https://example.com/sprinklers");
  assert.equal(normalized.domain, "example.com");
  assert.deepEqual([...pending], [opaque]);
  assert.deepEqual(normalized.links, [{ url: null, domain: null, google_redirect_url: opaque, destination_status: "UNRESOLVED" }]);
  const repaired = sourceObject(normalizeOrganicResult(normalized, { destinations: new Map([[opaque, "https://other.example/"]]) }));
  assert.deepEqual(repaired.links, [{
    url: "https://other.example/", domain: "other.example", google_redirect_url: opaque, destination_status: "RESOLVED",
  }]);
  const providerResolved = sourceObject(normalizeOrganicResult({ type: "organic", url: "https://example.com/repair", domain: "google.com" }));
  assert.equal(providerResolved.domain, "example.com");
});
