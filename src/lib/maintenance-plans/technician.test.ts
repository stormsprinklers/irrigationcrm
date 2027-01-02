import test from "node:test";
import assert from "node:assert/strict";
import type { prisma } from "@/lib/prisma";
import type { EnrollmentDTO } from "./types";
import { canReadCustomerPlans, canViewMaintenancePlans, canManageEnrollments, canManageTemplates, canRefundPlanCharges } from "./permissions";
import { technicianPlanExpiry, technicianEnrollment } from "./technician";

const user = { id: "employee", companyId: "company", role: "TECH" };
const now = new Date("2027-01-01T12:00:00Z");
const day = 86400000;

test("technician reads stay separate from plan administration and installer permissions", () => {
  assert.ok(canReadCustomerPlans("TECH"));
  assert.ok(!canReadCustomerPlans("INSTALLER"));
  for (const role of ["TECH", "INSTALLER"] as const) {
    assert.ok(!canManageEnrollments(role) && !canViewMaintenancePlans(role));
    assert.ok(!canManageTemplates(role) && !canRefundPlanCharges(role));
  }
  for (const role of ["ADMIN", "MANAGER", "CSR", "SALES", "MARKETER"]) assert.ok(canReadCustomerPlans(role));
});

test("customer-scoped access requires qualifying service and ends when the last eligible visit expires", async () => {
  const visit = { status: "COMPLETED", startAt: new Date(+now - 89 * day), endAt: now };
  const visits = [visit];
  const store = { visit: { findMany({ where }: {where: Record<string, unknown>}) {
    assert.equal(where.companyId, "company");
    assert.equal(where.customerId, "customer");
    assert.deepEqual(where.OR, [{ assignedUserId: "employee" }, { additionalAssignees: { some: { userId: "employee" } } }, { crewId: { in: ["crew"] } }]);
    return visits;
  } } } as unknown as typeof prisma;
  const expiry = () => technicianPlanExpiry(user, "customer", now, store, async () => ["crew"]);
  assert.equal(await technicianPlanExpiry(user, null), null);
  assert.equal(await technicianPlanExpiry({ ...user, role: "INSTALLER" }, "customer"), null);
  assert.equal(await expiry(), +now + day);
  visits.push({ status: "SCHEDULED", startAt: new Date(+now + 2 * day), endAt: new Date(+now + 3 * day) });
  assert.equal(await expiry(), +now + 3 * day);
  visits.length = 0;
  assert.equal(await expiry(), null);
});

test("field records omit billing history, signatures, and links to other staff visits", () => {
  const record = technicianEnrollment({
    id: "plan", customer: {id: "customer"}, template: {name: "Annual"}, agreementSigner: "private",
    billingPeriods: [{ invoiceId: "invoice" }], planVisits: [{id:"season", visit:{id:"job"}}],
  } as unknown as EnrollmentDTO);
  assert.equal(record.template.name, "Annual");
  assert.ok(!("billingPeriods" in record) && !("agreementSigner" in record));
  assert.ok(!("visit" in record.planVisits![0]));
});
