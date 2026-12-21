import test from "node:test";
import assert from "node:assert/strict";
import { compareRows, metricKey, ranges } from "../city-comparison";
import { fetchOrganicRankings } from "../../serpapi/client";

test("uses adjacent 28-day periods spanning November 19", () => {
  assert.deepEqual(ranges("2026-12-16"), [
    {startDate:"2026-11-19", endDate:"2026-12-16"},
    {startDate:"2026-10-22", endDate:"2026-11-18"}
  ]);
});

test("keeps city names, near me, broad and device results separate", () => {
  const page = "https://www.stormsprinklers.com/sprinkler-repair-installation/orem";
  const row = (keys: string[], position: number, impressions = 1) => ({keys, position, impressions, clicks: 0});
  const data = compareRows(["Orem", "North Ogden"], [
    row(["sprinkler repair north ogden","MOBILE"], 4),
    row(["sprinkler repair ogden","MOBILE"], 10)
  ], [
    row(["sprinkler repair","DESKTOP",page], 10),
    row(["sprinkler repair","DESKTOP",page+"?utm_source=test"], 50, 3),
    row(["sprinkler repair","MOBILE",page], 3),
    row(["sprinkler repair near me","MOBILE",page], 5),
    row(["sprinkler repair near me","TABLET",page], 90),
    row(["sprinkler repair service","MOBILE",page], 80)
  ]);
  assert.equal(Object.keys(data).length,4);
  assert.equal(data[metricKey("Orem","sprinkler repair","Broad","DESKTOP")].position,40);
  assert.equal(data[metricKey("Orem","sprinkler repair","Broad","MOBILE")].position,3);
  assert.equal(data[metricKey("Orem","sprinkler repair","Near me","MOBILE")].position,5);
  assert.equal(data[metricKey("North Ogden","sprinkler repair","City named","MOBILE")].position,4);
});

test("organic checks change only device, and default to mobile", async t => {
  const old = process.env.SERPAPI_API_KEY;
  process.env.SERPAPI_API_KEY = "offline-test";
  t.after(() => {
    if (old === undefined) delete process.env.SERPAPI_API_KEY;
    else process.env.SERPAPI_API_KEY = old;
  });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input);
    calls.push(url.searchParams.get("device")!);
    assert.equal(url.searchParams.get("lat"),"40.3");
    assert.equal(url.searchParams.get("lon"),"-111.7");
    assert.equal(url.searchParams.get("q"),"sprinkler repair");
    return Response.json({organic_results:[{title:"Storm",link:"https://www.stormsprinklers.com/",position:2}]});
  });
  for (const device of [undefined, "desktop", "mobile"] as const) {
    const result = await fetchOrganicRankings({device, websiteUrl:"https://stormsprinklers.com",
      keyword:"sprinkler repair",canonicalName:"Orem,Utah,United States", latitude:40.3,longitude:-111.7});
    assert.equal(result.ourRank,2);
  }
  assert.deepEqual(calls, ["mobile","desktop","mobile"]);
});
