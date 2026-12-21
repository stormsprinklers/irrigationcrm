import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../prisma";
import { signMobileAccessToken } from "../tokens";
import { GET as catalog } from "../../../app/api/checklist-templates/route";
import { POST as assign } from "../../../app/api/visits/[id]/checklists/route";
process.env.AUTH_SECRET = "checklist-test-only";
process.env.MOBILE_JWT_SECRET = "checklist-mobile-test-only";
function stub(t: TestContext, model: any, method: string, fn: (...args: any[]) => any) {
  const original = model[method]; const spy = t.mock.fn(fn); model[method] = spy;
  t.after(() => { model[method] = original; }); return spy;
}
const user = { id: "tech", companyId: "demo", role: "TECH", status: "ACTIVE", systemKind: null };
async function request(body?: object) {
  const token = await signMobileAccessToken({ sub: user.id, companyId: user.companyId, role: user.role });
  return new NextRequest("https://crm.example.com/api/visits/visit/checklists", { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
test("technician catalog lists only active same-company templates", async t => {
  stub(t, prisma.user, "findUnique", async () => user);
  const lookup = stub(t, prisma.checklistTemplate, "findMany", async () => []);
  assert.equal((await catalog(await request())).status, 200);
  assert.deepEqual(lookup.mock.calls[0].arguments[0].where, { companyId: "demo", active: true });
});
test("assignment enforces visit access and uses an idempotent same-company template", async t => {
  stub(t, prisma.user, "findUnique", async () => user);
  let assignedUserId = "other";
  stub(t, prisma.visit, "findFirst", async () => ({ id: "visit", companyId: "demo", assignedUserId, additionalAssignees: [], crewId: null, createdByUserId: "other" }));
  const lookup = stub(t, prisma.checklistTemplate, "findFirst", async () => ({ id: "template", name: "Materials", requiredForCompletion: true, items: [] }));
  const upsert = stub(t, prisma.visitChecklist, "upsert", async () => ({ id: "checklist", templateId: "template", name: "Materials", requiredForCompletion: true, status: "NOT_STARTED", appliedAt: new Date(), completedAt: null, items: [] }));
  const params = { params: Promise.resolve({ id: "visit" }) };
  assert.equal((await assign(await request({ templateId: "template" }), params)).status, 403);
  assert.equal(lookup.mock.calls.length, 0);
  assignedUserId = "tech";
  assert.equal((await assign(await request({ templateId: "template" }), params)).status, 200);
  assert.deepEqual(lookup.mock.calls[0].arguments[0].where, { id: "template", companyId: "demo", active: true });
  assert.deepEqual(upsert.mock.calls[0].arguments[0].where, { visitId_templateId: { visitId: "visit", templateId: "template" } });
  assert.deepEqual(upsert.mock.calls[0].arguments[0].update, {});
});
