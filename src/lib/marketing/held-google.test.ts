import assert from "node:assert/strict";
import test from "node:test";
import { heldGoogleFilter } from "./pipeline-conversion-delivery";

test("hold only unsent Google deliveries before each company's own activation time", () => {
  const a = new Date("2026-12-25T01:00Z");
  const b = new Date("2026-12-27T02:00Z");
  assert.equal(heldGoogleFilter([]), undefined);
  assert.deepEqual(heldGoogleFilter([
    { id: "one", googleAdsPipelineConfiguredAt: a },
    { id: "two", googleAdsPipelineConfiguredAt: b },
    { id: "three", googleAdsPipelineConfiguredAt: null },
  ]), {
    platform: "GOOGLE", status: { not: "SENT" },
    event: { OR: [
      { companyId: "one", occurredAt: { lt: a } },
      { companyId: "two", occurredAt: { lt: b } },
    ] },
  });
});
