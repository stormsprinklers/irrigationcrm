import test from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { importedMilestone } from "./imported-pipeline";

const row = {
  companyId: "test", customerId: "customer", stage: "SOLD" as const,
  occurredAt: new Date("2026-12-05Z"), configuredAt: new Date("2026-12-01Z"),
  leadAt: new Date("2026-12-02Z"), source: "Phone call", invoiceId: "invoice",
  invoiceTotal: new Prisma.Decimal(125), estimateId: "estimate", estimateTotal: new Prisma.Decimal(100),
  email: "test@example.com", phone: null, gclid: null, gbraid: null, wbraid: null, userAgent: null,
};

test("imported milestones use stage-specific amounts and source records", () => {
  const sold = importedMilestone(row);
  assert.equal(sold.canDeliver, true);
  assert.equal(sold.event.sourceEntityId, "invoice");
  assert.equal(sold.event.value?.toNumber(), 125);
  assert.equal(importedMilestone({...row, stage:"CONVERTED"}).event.value?.toNumber(), 100);
  assert.equal(importedMilestone({...row, stage:"QUALIFIED"}).event.value, null);
});

test("history, pre-lead events and events without matching identifiers stay internal", () => {
  assert.equal(importedMilestone(row, true).event.emailSha256, undefined);
  assert.equal(importedMilestone(row, true).canDeliver, false);
  assert.equal(importedMilestone({...row, configuredAt:null}).canDeliver, false);
  assert.equal(importedMilestone({...row, leadAt:new Date("2026-12-10Z")}).canDeliver, false);
  assert.equal(importedMilestone({...row, email:null}).canDeliver, false);
});
