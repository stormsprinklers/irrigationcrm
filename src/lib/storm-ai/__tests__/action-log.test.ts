import { test } from "node:test";
import assert from "node:assert/strict";
import { actionStatus, actionTarget, logWhere } from "../action-log";
import { settingsPathAccess, canWriteCompanySettings } from "../../settings/access";

const zone = "America/Denver";
const cutoff = new Date("2026-12-20T12:00:00Z");

test("only admins and managers can access the action log", () => {
  for (const role of ["ADMIN", "MANAGER", "SALES", "TECH", "CSR", "INSTALLER", "MARKETER", "UNKNOWN", undefined]) {
    const allowed = role === "ADMIN" || role === "MANAGER";
    assert.equal(canWriteCompanySettings(role), allowed);
    assert.equal(settingsPathAccess("/settings/storm-ai/action-log", { role }) !== "hidden", allowed);
  }
});

test("employee and date filters retain the company boundary across daylight saving time", () => {
  const where = logWhere("org", {
    employee: "someone", action: "send_email", from: "2026-03-08", to: "2026-03-08", status: "accepted",
  }, zone, cutoff);
  assert.deepEqual(where, {
    companyId: "org", userId: "someone", operation: "send_email", state: "accepted",
    createdAt: { gte: new Date("2026-03-08T07:00:00Z"), lt: new Date("2026-03-09T06:00:00Z") },
  });
});

test("expired requests remain visible and never replace recorded decisions", () => {
  assert.equal(actionStatus("pending", cutoff, cutoff), "expired");
  assert.equal(actionStatus("pending", new Date(+cutoff + 1), cutoff), "pending");
  for (const state of ["accepted","rejected","processing","check_result","dial_requested"]) {
    assert.equal(actionStatus(state, new Date(0), cutoff), state);
  }
  assert.deepEqual(logWhere("org", {status:"expired"}, zone, cutoff),
    {companyId:"org", state:"pending", createdAt:{lte:cutoff}});
  assert.deepEqual(logWhere("org", {status:"pending"}, zone, cutoff),
    {companyId:"org", state:"pending", createdAt:{gt:cutoff}});
});

test("summary shows the affected record without dumping private snapshot fields", () => {
  assert.equal(actionTarget({customer:{name:"Example",phone:"123"},invoice:{invoiceNumber:"INV-101"}}, {body:"Private"}), "Example · INV-101");
  assert.equal(actionTarget({}, {title:"Deployment test"}), "Deployment test");
});
