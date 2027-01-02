import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {installationQuote} from "./quote";
import type {EstimateDTO} from "@/lib/estimates/types";

test("Designer zone suggestions and revisions are isolated by estimate option", () => {
  const fixture = {
    attachments: [{id:"install_plan_" + createHash("sha256").update("a").digest("hex"), createdAt:"first"}],
    lineItems: [
      {id:"install-line-b",optionId:"b",name:"16 Zone System",sku:"INST-SYSTEM"},
      {id:"manual",optionId:"a",name:"21 Zone System",sku:"INST-SYSTEM"},
      {id:"install-line-a",optionId:"a",name:"12 Zone System",sku:"INST-SYSTEM"},
    ],
  } as unknown as EstimateDTO;
  assert.equal(installationQuote(fixture, "b"), null);
  assert.deepEqual(installationQuote(fixture, "a"), {revision:"first",zones:12});
  fixture.attachments[0].createdAt = "second";
  fixture.lineItems[2].name = "Custom install";
  assert.deepEqual(installationQuote(fixture, "a"), {revision:"second",zones:null});
});
