import test from "node:test";
import assert from "node:assert/strict";
import { extractIntegrationKey, hashIntegrationKey, generateIntegrationKey, integrationMethodAllowed } from "../keys";

test("extractIntegrationKey reads bearer token", () => {
  const req = new Request("http://localhost", {
    headers: { Authorization: "Bearer crm_int_test123" },
  });
  assert.equal(extractIntegrationKey(req), "crm_int_test123");
});

test("hashIntegrationKey is stable", () => {
  assert.equal(hashIntegrationKey("crm_int_a"), hashIntegrationKey("crm_int_a"));
});

test("credential scope participates in lookup and limits allowed methods", () => {
  const read = generateIntegrationKey("read"), submit = generateIntegrationKey("submit");
  assert.equal(integrationMethodAllowed(read.rawKey, "GET"), true);
  assert.equal(integrationMethodAllowed(read.rawKey, "DELETE"), false);
  assert.equal(integrationMethodAllowed(read.rawKey, "POST"), false);
  assert.equal(integrationMethodAllowed(submit.rawKey, "GET"), false);
  assert.equal(integrationMethodAllowed(submit.rawKey, "POST"), true);
  assert.notEqual(hashIntegrationKey(read.rawKey.replace("_ro_", "_")), read.keyHash);
});
