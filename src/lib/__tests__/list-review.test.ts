import test from "node:test";
import assert from "node:assert/strict";
import { LeadStatus, VisitStatus } from "@prisma/client";
import { isolatedModule } from "./review-sandbox";
import * as paging from "@/lib/list-page";
import { settingsChanges } from "@/lib/company/settings-changes";

test("unchanged company settings stay out of the booking patch", () => {
  const before = {id: "company", emailSenderName: "Original", onlineBookingEnabled: true, slots: [2]};
  assert.deepEqual(settingsChanges(before, {...before, onlineBookingEnabled: false, slots: [2]}),
    {onlineBookingEnabled: false});
});

test("page and status validation rejects malformed queries", () => {
  for (const invalid of ["page=0", "page=-1", "page=1.9", "page=1000000", "status=bogus"]) {
    assert.equal(paging.listPage(new URLSearchParams(invalid), ["NEW"]), null);
  }
  assert.deepEqual(paging.pageWindow(3), {skip: 100, take: 50});
  assert.deepEqual(paging.pageWindow(undefined, 200), {take: 200});
});

test("paginated visits retain field scope and reject a caller-supplied company", async () => {
  for (const role of ["TECH", "ADMIN"]) {
    const actor = {companyId: "session-company", id: "employee", role};
    const fieldScope = { assignedUserId: actor.id };
    let reads = 0;
    const { GET } = isolatedModule<typeof import("@/app/api/visits/route")>("src/app/api/visits/route.ts", {
      "next/server": { NextResponse: Response },
      "@prisma/client": { VisitStatus },
      "@/lib/list-page": paging,
      "@/lib/api-auth": { requireSessionUser: async () => actor },
      "@/lib/employees": {isFieldRole: (value: string) => value === "TECH"},
      "@/lib/field/access": {fieldScheduleWhere: async (user: unknown) => {
        assert.equal(user, actor);
        return fieldScope;
      }},
      "@/lib/visits/queries": {listVisitsForCompany: async (companyId: string, filters: Record<string, unknown>) => {
        assert.equal(companyId, actor.companyId);
        assert.equal(filters.extraWhere, role === "TECH" ? fieldScope : undefined);
        assert.equal(filters.page, 2);
        reads++;
        return {rows: [], total: 51};
      }},
    });
    const request = (page: string) => GET({nextUrl: new URL("https://test.invalid/?companyId=other&page=" + page)} as Parameters<typeof GET>[0]);
    assert.equal((await request("0")).status, 400);
    assert.equal((await (await request("2")).json()).total, 51);
    assert.equal(reads, 1);
  }
});

test("Giving filters and errors survive paged lead requests", async () => {
  const { GET } = isolatedModule<typeof import("@/app/api/leads/route")>("src/app/api/leads/route.ts", {
    "next/server": { NextResponse: Response },
    "@prisma/client": { LeadStatus },
    "@/lib/create-request": {},
    "@/lib/request-error": {requestError: () => new Response(null, { status: 500 })},
    "@/lib/list-page": paging,
    "@/lib/api-auth": {requireSessionUser: async () => ({companyId: "local"})},
    "@/lib/prisma": {},
    "@/lib/leads/queries": {listLeads: async (companyId: string, filters: Record<string,unknown>) => {
      if (filters.search === "error") throw new Error("unavailable");
      assert.equal(companyId, "local");
      assert.equal(filters.page, 2);
      assert.equal(filters.search, "test");
      assert.equal(filters.status, "NEW");
      assert.equal(filters.category, "GIVING");
      return {rows: [], total: 76};
    }},
  });
  const request = (search: string) => GET({nextUrl: new URL("https://test.invalid/?page=2&category=giving&status=NEW&search=" + search)} as Parameters<typeof GET>[0]);
  assert.equal((await (await request("test")).json()).total, 76);
  assert.equal((await request("error")).status, 500);
});
