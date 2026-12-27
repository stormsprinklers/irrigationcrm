import { test } from "node:test";
import assert from "node:assert/strict";
import { findPipelineAction, managerError, pipelineDestination, validatePipelineActions } from "./pipeline-destination";

test("reuses existing offline imports and ignores unrelated call tracking actions", () => {
  const actions = new Map([["Offline - Qualified Lead", 1], ["CTM - Booked", 2]]);
  assert.equal(findPipelineAction(actions, "CRM Pipeline - Qualified Lead"), 1);
  assert.equal(findPipelineAction(actions, "CRM Pipeline - Sold"), undefined);
  actions.set("CRM Pipeline - Qualified Lead", 3);
  assert.equal(findPipelineAction(actions, "CRM Pipeline - Qualified Lead"), 3);
});

test("shows Google field errors and omits customer values from live delivery errors", () => {
  const error = {message:"There was a problem with the request.", details:[
    {reason:"INVALID_ARGUMENT"}, {fieldViolations:[{field:"events[0]", reason:"INVALID_VALUE", description:"Test detail"}]},
  ]};
  assert.equal(managerError(error), "events[0] INVALID_VALUE");
  assert.equal(managerError(error, true), "events[0] INVALID_VALUE Test detail");
});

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
    assert.deepEqual(body.events[0].destinationReferences, [body.destinations[0].reference]);
    requests.push(body.destinations[0].productDestinationId);
    return Response.json({});
  });
  await validatePipelineActions("test", "0982", "0982", actions);
  assert.deepEqual(requests, ["1", "2", "3", "4"]);
  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: { message: "Missing scope" } }, { status: 403 }));
  await assert.rejects(validatePipelineActions("test", "0982", "0982", actions), /Missing scope/);
});
