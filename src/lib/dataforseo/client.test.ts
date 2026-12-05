import assert from "node:assert/strict";
import test from "node:test";

import { fetchMapsSerp } from "@/lib/dataforseo/client";

test("uses a Maps URL for coordinate searches", async () => {
  const originalFetch = globalThis.fetch;
  const originalLogin = process.env.DATAFORSEO_LOGIN;
  const originalPassword = process.env.DATAFORSEO_PASSWORD;
  let requestBody: unknown;

  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  globalThis.fetch = (async (_input, init) => {
    requestBody = JSON.parse(String(init?.body));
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
  } finally {
    globalThis.fetch = originalFetch;
    if (originalLogin === undefined) delete process.env.DATAFORSEO_LOGIN;
    else process.env.DATAFORSEO_LOGIN = originalLogin;
    if (originalPassword === undefined) delete process.env.DATAFORSEO_PASSWORD;
    else process.env.DATAFORSEO_PASSWORD = originalPassword;
  }

  const task = (requestBody as Array<Record<string, unknown>>)[0];
  assert.equal(task.location_coordinate, undefined);
  assert.equal(
    task.url,
    "https://www.google.com/maps/search/Pure%20Irrigation%20Sprinkler%20Repair/@40.3900000,-111.8500000,11z?hl=en"
  );
  assert.equal(task.search_places, true);
  assert.equal(task.search_this_area, false);
});
