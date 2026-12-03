import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/timesheets/route";
import { signMobileAccessToken } from "@/lib/mobile-auth/tokens";
import { prisma } from "@/lib/prisma";

process.env.MOBILE_JWT_SECRET = "timesheet-create-test-only-secret";

const shift = {
  userId: "employee",
  clockInAt: "2025-01-06T16:00:00.000Z",
  clockOutAt: "2025-01-06T20:00:00.000Z",
  reason: "Missed punch",
};

test("manual timesheets enforce role, company, time, and overlap rules and audit successful adds", async (t) => {
  let role = "TECH";
  let employee: { id: string; name: string } | null = null;
  let overlaps = false;

  const originalFindUnique = prisma.user.findUnique;
  Object.assign(prisma.user, {
    findUnique: async () => ({
      id: "staff",
      companyId: "company-a",
      role,
      status: "ACTIVE",
      name: "Office Staff",
      email: "staff@example.com",
    }),
  });
  t.after(() => { prisma.user.findUnique = originalFindUnique; });
  const findEmployee = t.mock.fn(async (_args: Prisma.UserFindFirstArgs) => employee);
  const findOverlap = t.mock.fn(async (_args: Prisma.TimeClockEntryFindFirstArgs) =>
    overlaps ? { id: "other-entry", clockOutAt: null } : null
  );
  const create = t.mock.fn(async ({ data }: Prisma.TimeClockEntryCreateArgs) => ({ ...data, id: "new-entry" }));
  const audit = t.mock.fn(async (_args: Prisma.StaffAuditLogCreateArgs) => ({}));
  const originalTransaction = prisma.$transaction;
  Object.assign(prisma, {
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({
      $executeRaw: async () => 1,
      user: { findFirst: findEmployee },
      timeClockEntry: { findFirst: findOverlap, create },
      staffAuditLog: { create: audit },
    }),
  });
  t.after(() => { prisma.$transaction = originalTransaction; });

  async function submit(body: object = shift) {
    const token = await signMobileAccessToken({ sub: "staff", companyId: "company-a", role });
    return POST(new NextRequest("https://crm.example.com/api/timesheets", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
  }

  assert.equal((await submit()).status, 403);
  role = "CSR";
  assert.equal((await submit({ ...shift, clockOutAt: shift.clockInAt })).status, 400);
  assert.equal((await submit()).status, 404);
  assert.deepEqual(findEmployee.mock.calls[0].arguments[0].where, {
    id: "employee", companyId: "company-a", status: "ACTIVE", systemKind: null,
  });

  employee = { id: "employee", name: "Field Employee" };
  overlaps = true;
  assert.equal((await submit()).status, 409);
  assert.deepEqual(findOverlap.mock.calls[0].arguments[0].where, {
    companyId: "company-a",
    userId: "employee",
    clockInAt: { lt: new Date(shift.clockOutAt) },
    OR: [{ clockOutAt: null }, { clockOutAt: { gt: new Date(shift.clockInAt) } }],
  });
  assert.equal(create.mock.callCount(), 0);
  assert.equal(audit.mock.callCount(), 0);

  overlaps = false;
  for (role of ["ADMIN", "MANAGER", "CSR"]) {
    const response = await submit();
    assert.equal(response.status, 201);
    assert.deepEqual((await response.json()).entry, {
      id: "new-entry",
      userId: shift.userId,
      userName: employee.name,
      clockInAt: shift.clockInAt,
      clockOutAt: shift.clockOutAt,
      durationHours: 4,
      inProgress: false,
    });
  }
  assert.deepEqual(audit.mock.calls[0].arguments[0].data, {
    companyId: "company-a",
    actorId: "staff",
    entityType: "TimeClockEntry",
    entityId: "new-entry",
    action: "CREATE",
    after: shift,
  });

  const openResponse = await submit({ ...shift, clockOutAt: null });
  assert.equal(openResponse.status, 201);
  assert.equal((await openResponse.json()).entry.inProgress, true);
});
