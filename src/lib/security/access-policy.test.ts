import assert from "node:assert/strict";
import test from "node:test";
import { canManageEmployeeAccounts, canManageEmployees, redactEmployeeForRole } from "../employees";
import { delaySeconds } from "./login-delay";
import { generateIntegrationKey, integrationMethodAllowed } from "../integrations/keys";
import { POST as linkAccounts } from "@/app/api/account/companies/route";
import { GET as lookupByEmail } from "@/app/api/account/companies/find/route";

test("only owners manage accounts and see compensation amounts, while managers retain operations", () => {
  for (const role of ["TECH", "INSTALLER", "CSR", "MANAGER", "SALES", "ADMIN", "UNKNOWN"]) {
    const record = redactEmployeeForRole({ hourlyRate: 25, annualSalary: 50000, commissionPercent: 2, payType: "HOURLY" }, role);
    assert.equal(canManageEmployeeAccounts(role), role === "ADMIN");
    assert.deepEqual([record.hourlyRate, record.annualSalary, record.commissionPercent],
      role === "ADMIN" ? [25, 50000, 2] : [null, null, null]);
    assert.equal(record.payType, ["MANAGER", "ADMIN"].includes(role) ? "HOURLY" : null);
  }
  assert.equal(canManageEmployees("MANAGER"), true);
});

test("cross-company email lookup and unverified account linking are disabled", async () => {
  assert.equal((await lookupByEmail()).status, 403);
  assert.equal((await linkAccounts()).status, 403);
});

test("failure delay begins after the fifth failure and increases", () => {
  assert.deepEqual([0, 4, 5, 6, 7, 10].map(delaySeconds), [0, 0, 30, 60, 120, 900]);
});

test("existing hex credentials keep their methods and integration scopes restrict new credentials", () => {
  const prior = "crm_int_" + "0123456789abcdef".repeat(4);
  for (const method of ["GET", "HEAD", "POST", "DELETE"]) {
    assert.equal(integrationMethodAllowed(prior, method), true);
    assert.equal(integrationMethodAllowed(generateIntegrationKey("full").rawKey, method), true);
    assert.equal(integrationMethodAllowed(generateIntegrationKey("read").rawKey, method), ["GET", "HEAD"].includes(method));
  }
});
