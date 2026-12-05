import assert from "node:assert/strict";
import test from "node:test";

import { fetchMapsSerp, fetchOrganicSerp } from "@/lib/dataforseo/client";

test("uses a Maps URL for grid searches and a named location with redirect resolution for branded audits", async () => {
  const originalFetch = globalThis.fetch;
  const originalLogin = process.env.DATAFORSEO_LOGIN;
  const originalPassword = process.env.DATAFORSEO_PASSWORD;
  const tasks: Array<Record<string, unknown>> = [];

  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  globalThis.fetch = (async (_input, init) => {
    tasks.push(...JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ status_code: 20000, tasks: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    await fetchMapsSerp({
      keyword: "Pure Irrigation Sprinkler Repair",
      latitude: 40.39,
      longitude: -111.85,
      zoom: 11,
      depth: 20,
      searchPlaces: true,
      searchThisArea: false,
    });
    await fetchOrganicSerp({
      keyword: "Pure Irrigation Sprinkler Repair",
      locationName: "Saratoga Springs,Utah,United States",
      resolveRedirects: true,
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalLogin === undefined) delete process.env.DATAFORSEO_LOGIN;
    else process.env.DATAFORSEO_LOGIN = originalLogin;
    if (originalPassword === undefined) delete process.env.DATAFORSEO_PASSWORD;
    else process.env.DATAFORSEO_PASSWORD = originalPassword;
  }

  const [task, organic] = tasks;
  assert.equal(task.location_coordinate, undefined);
  assert.equal(
    task.url,
    "https://www.google.com/maps/search/Pure%20Irrigation%20Sprinkler%20Repair/@40.3900000,-111.8500000,11z?hl=en"
  );
  assert.equal(task.search_places, true);
  assert.equal(task.search_this_area, false);
  assert.equal(organic.location_coordinate, undefined);
  assert.equal(organic.location_name, "Saratoga Springs,Utah,United States");
  assert.equal(organic.resolve_goto_urls, true);
});
