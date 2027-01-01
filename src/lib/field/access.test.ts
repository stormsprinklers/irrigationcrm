import test from "node:test";
import assert from "node:assert/strict";
import { fieldHistoryWindow, serviceVisitWhere, canAccessFieldCustomerComms } from "./access";

const now = new Date("2027-01-01T14:00:00Z");
const tech = { companyId: "a", id: "t", role: "TECH" };
const past = new Date("2026-10-03T14:00:00Z");
const future = new Date("2027-01-15T14:00:00Z");

test("history is a rolling 90 days for field staff only", async () => {
  for (const role of ["TECH", "INSTALLER"]) {
    assert.deepEqual(fieldHistoryWindow({ ...tech, role }, now), { gte: past, lte: now });
    assert.equal(await canAccessFieldCustomerComms({ ...tech, role }, null), false);
  }
  for (const role of ["ADMIN", "MANAGER", "CSR"]) {
    assert.equal(fieldHistoryWindow({ ...tech, role }, now), undefined);
    assert.equal(await canAccessFieldCustomerComms({ ...tech, role }, null), true);
  }
});

test("service requires assignment, company, and qualifying status within inclusive bounds", () => {
  const where = serviceVisitWhere(tech, ["crew"], now);
  assert.equal(where.companyId, "a");
  assert.deepEqual(where.OR, [
    { assignedUserId: "t" },
    { additionalAssignees: { some: { userId: "t" } } },
    { crewId: { in: ["crew"] } },
  ]);
  assert.ok(Array.isArray(where.AND));
  const rules = where.AND[0].OR;
  assert.ok(rules);
  assert.equal(rules.length, 2);
  assert.deepEqual(rules[0].startAt, { gte: past, lte: now });
  assert.deepEqual(rules[0].status, { in: ["COMPLETED", "IN_PROGRESS", "PAUSED"] });
  assert.deepEqual(rules[1].startAt, { gte: past, lte: future });
  assert.deepEqual(rules[1].endAt, { gte: now });
  assert.deepEqual(rules[1].status, { in: ["SCHEDULED", "EN_ROUTE", "IN_PROGRESS"] });
});

test("field list and direct customer lookups use the same assignments and reject unrelated records", async (t) => {
  const { prisma } = await import("../prisma");
  const { fieldCustomerCommsWhere } = await import("./access");
  const { customerListWhere } = await import("../customers/queries");
  // Only substitute the database boundary. No real customer data is used.
  const stub = (model: object, method: string, handler: (args: { where: Record<string, unknown> }) => Promise<unknown>) => {
    const before = Reflect.get(model, method);
    Reflect.set(model, method, handler);
    t.after(() => { Reflect.set(model, method, before); });
  };
  stub(prisma.crewMember, "findMany", async () => [{ crewId: "crew" }]);
  stub(prisma.crew, "findMany", async () => []);
  stub(prisma.visit, "findMany", async ({ where }) => {
    assert.deepEqual(where.OR, serviceVisitWhere(tech, ["crew"]).OR);
    assert.ok(where.AND);
    assert.equal(where.companyId, tech.companyId);
    return [{ customerId: "permitted" }];
  });
  stub(prisma.visit, "findFirst", async ({ where }) => {
    assert.deepEqual(where.OR, serviceVisitWhere(tech, ["crew"]).OR);
    assert.ok(where.AND);
    assert.equal(where.companyId, tech.companyId);
    return where.customerId === "permitted" ? { id: "visit" } : null;
  });
  const scope = await fieldCustomerCommsWhere(tech);
  assert.deepEqual(scope, { customerId: { in: ["permitted"] } });
  const list = customerListWhere(tech.companyId, { search: "Sam", eligibleIds: scope?.customerId.in });
  assert.deepEqual(list.id, { in: ["permitted"] });
  assert.deepEqual(customerListWhere("a", { eligibleIds: [] }).id, { in: [] });
  assert.equal(await canAccessFieldCustomerComms(tech, "permitted"), true);
  assert.equal(await canAccessFieldCustomerComms(tech, "unrelated"), false);
  assert.equal(await fieldCustomerCommsWhere({ ...tech, role: "ADMIN" }), null);
});

test("call list, customer thread, and direct transcript lookup apply the same date constraints", async (t) => {
  const { prisma } = await import("../prisma");
  const { listCallHistory, listCustomerCallHistory, getCallHistoryDetail } = await import("../voice/call-history-queries");
  const window = fieldHistoryWindow(tech, now);
  const seen: unknown[] = [];
  for (const method of ["findFirst", "findMany"]) {
    const before = Reflect.get(prisma.callLog, method);
    Reflect.set(prisma.callLog, method, async ({ where }: { where: Record<string, unknown> }) => {
      seen.push(where.startedAt);
      assert.equal(where.companyId, "a");
      return method === "findFirst" ? null : [];
    });
    t.after(() => { Reflect.set(prisma.callLog, method, before); });
  }
  await listCallHistory("a", 10, { customerIds: ["a1"], startedAt: window });
  await listCustomerCallHistory("a", "a1", 50, window);
  await getCallHistoryDetail("a", "call", window);
  assert.deepEqual(seen, [window, window, window]);
});
