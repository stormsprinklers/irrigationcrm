import { test } from "node:test";
import assert from "node:assert/strict";
import { pipelineDestination, validatePipelineActions } from "./pipeline-destination";

test("routes conversions by owner, independently of client and manager login", () => {
  const managed = pipelineDestination("customers/9688/conversionActions/123", "7646", "9688");
  assert.equal(managed.operatingAccount.accountId, "9688");
  assert.equal(managed.productDestinationId, "123");
  assert.equal(pipelineDestination("customers/7646/conversionActions/23", "7646", "9688").operatingAccount.accountId, "7646");
  assert.equal(pipelineDestination("456", "0982", null).operatingAccount.accountId, "0982");
  assert.throws(() => pipelineDestination("customers/abc/conversionActions/1", "7646", null));
});

test("setup checks all four destinations with validation only and rejects partial access", async t => {
  const requests: string[] = [];
  const actions = { lead: "1", qualified: "2", converted: "3", sold: "4" };
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    assert.equal(body.validateOnly, true);
    requests.push(body.destinations[0].productDestinationId);
    return Response.json({});
  });
  await validatePipelineActions("test", "0982", "0982", actions);
  assert.deepEqual(requests, ["1", "2", "3", "4"]);
  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: { message: "Missing scope" } }, { status: 403 }));
  await assert.rejects(validatePipelineActions("test", "0982", "0982", actions), /Missing scope/);
});
