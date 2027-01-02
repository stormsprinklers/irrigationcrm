import { readFileSync } from "node:fs";
import { settingsRequest } from "@/lib/company/settings-changes";
import test from "node:test";
import assert from "node:assert/strict";
import { computeLineItemTotal, computeTotals, sumDiscounts } from "@/lib/visits/totals";
import { draftWindow } from "@/lib/schedule/draft-window";
import { operationFailure } from "@/lib/security/operation-failure";
import { isolatedModule } from "./review-sandbox";
import { pollVisible } from "@/lib/poll";

test("quote and invoice components sum to the displayed amount across half cents and tax", () => {
  assert.equal(computeLineItemTotal(0.5, 4.01), 2.01);
  for (const discounts of [[10], [5, 5], [2, 8]]) {
    const off = sumDiscounts(20.25, discounts.map(amount => ({ type: "PERCENT", amount })));
    assert.equal(off, 2.03);
    assert.equal(computeTotals(20.25, off).total, 18.22);
    assert.deepEqual(computeTotals(20.25, off, 1.005), { subtotal: 20.25, discountTotal: 2.03, tax: 1.01, total: 19.23 });
  }
  assert.equal(computeTotals(1, 2).total, 0);
});

test("draft starts the next business calendar day across Denver clock changes", () => {
  for (const [evening, expected] of [
    ["2026-03-08T05:30Z", "2026-03-08T15:00:00.000Z"],
    ["2026-11-01T04:30Z", "2026-11-01T16:00:00.000Z"],
  ]) {
    const draft = draftWindow("America/Denver", new Date(evening));
    assert.equal(draft.startAt.toISOString(), expected);
    assert.equal(+draft.endAt - +draft.startAt, 7200000);
  }
});

test("monitoring flags repeated failures and drops arbitrary exception text", t => {
  const records: string[] = [];
  t.mock.method(console, "error", (...args: string[]) => records.push(...args));
  for (let i=0; i<3; i++) operationFailure("portal.contact");
  operationFailure("person@example.invalid body 555-0101 secret");
  assert.equal(JSON.parse(records[2]).event, "repeated_operation_failure");
  assert.equal(JSON.parse(records[3]).operation, "unknown");
  assert.doesNotMatch(records.join(""), /person|body|555|secret/);
});

test("only an administrator may read or request company overdue drafts", async () => {
  for (const role of ["PORTAL","CSR","TECH","MARKETER","MANAGER","ADMIN"]) {
    let writes = 0;
    const actor = {companyId: "mine", role};
    const routes = isolatedModule<typeof import("@/app/api/invoices/plan-drafts/route")>(
      "src/app/api/invoices/plan-drafts/route.ts", {
        "next/server": {NextResponse: Response},
        "@/lib/request-error": {},
        "@/lib/api-auth": {requireSessionUser: async () => actor, forbiddenResponse: () => new Response(null,{status:403})},
        "@/lib/maintenance-plans/late-invoices": {
          pendingPlanDrafts: async (id:string) => { assert.equal(id, "mine"); return []; },
          ensureLatePlanBillingInvoices: async (id:string) => { assert.equal(id, "mine"); writes++; return {created:1}; }
        }
      });
    assert.equal((await routes.GET()).status,role === "ADMIN" ? 200 : 403);
    assert.equal(writes,0);
    const response = await routes.POST(new Request("https://example.invalid",{method:"POST",
      body:JSON.stringify({companyId:"other",id:"period",customerId:"client",dueDate:"2025-01-02",cents:5000})}));
    assert.equal(response.status,role === "ADMIN" ? 201 : 403);
    assert.equal(writes,role === "ADMIN" ? 1 : 0);
  }
});

test("five simulated minutes in two tabs, background throttling and immediate return to focus", async t => {
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const globals = globalThis as unknown as Record<string, unknown>;
  const prior = [globals.window, globals.document];
  try {
    for (const hidden of [false, true]) {
      now = 0;
      let loads = 0;
      let timer = async () => {};
      const tab = Object.assign(new EventTarget(), { hidden });
      const host = Object.assign(new EventTarget(), {
        setInterval: (f: typeof timer) => { timer = f; return 1; }, clearInterval: () => {}
      });
      globals.window = host;
      globals.document = tab;
      const stop = pollVisible(async () => { loads++; await Promise.resolve(); });
      host.dispatchEvent(new Event("focus"));
      await new Promise(resolve => setImmediate(resolve));
      for (now=5000; now<=300000; now+=5000) await timer();
      assert.equal(loads, hidden ? 11 : 61);
      tab.hidden = false;
      tab.dispatchEvent(new Event("visibilitychange"));
      host.dispatchEvent(new Event("focus"));
      assert.equal(loads, hidden ? 12 : 62);
      stop();
      now += 60000;
      await timer();
      assert.equal(loads, hidden ? 12 : 62);
    }
  } finally {
    [globals.window, globals.document] = prior;
  }
});

import { dashboardForeground } from "@/lib/brand-palette";
import { canManageCampaigns } from "@/lib/marketing/access";
import { optionSnapshot } from "@/lib/holiday-lighting/option-snapshot";
import { EMPTY_HOLIDAY_MEASUREMENTS, DEFAULT_HOLIDAY_SELECTIONS } from "@/lib/holiday-lighting/types";

test("a catalog edit preserves the painted image while a style change invalidates it", () => {
  const original = {
    id: "main", label: "test", measurements: EMPTY_HOLIDAY_MEASUREMENTS,
    selections: DEFAULT_HOLIDAY_SELECTIONS, previewImageUrl: "test-image"
  };
  const options = [original, {...original,id:"extra"}];
  const [first, second] = optionSnapshot(options, "main", original.measurements, {...original.selections, notes:"new"});
  assert.equal(first.previewImageUrl, original.previewImageUrl);
  assert.equal(first.selections.notes, "new");
  assert.notEqual(first.measurements, original.measurements);
  assert.equal(second, options[1]);
  const [changed] = optionSnapshot(options, "main", original.measurements, {...original.selections,defaultLightStyleKey:"different"});
  assert.equal(changed.previewImageUrl,undefined);
  assert.equal(original.previewImageUrl,"test-image");
});

test("campaign access stays with office marketing roles", () => {
  for (const role of ["ADMIN","MANAGER","SALES","MARKETER","SOCIAL_MEDIA_MANAGER"]) assert.ok(canManageCampaigns(role));
  for (const role of ["TECH","INSTALLER","CSR","AFFILIATE","BULB_PREP","PORTAL",""]) assert.equal(canManageCampaigns(role),false);
});

test("dashboard button label contrast reaches 4.5 for light, mid and dark palettes", () => {
  function light(color:string) {
    const rgb = [1,3,5].map(index => Number.parseInt(color.slice(index,index+2),16)/255)
      .map(c => c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
    return 0.05 + rgb[0]*0.2126 + rgb[1]*0.7152 + rgb[2]*0.0722;
  }
  for (const color of ["#4C9BC8","#145142","#A71C31","#838383","#000000","#FFFFFF"]) {
    const a = light(color), b = light(dashboardForeground(color));
    assert.ok(Math.max(a,b) / Math.min(a,b) >= 4.5, color);
  }
});

test("sender changes cannot replay booking fields, palette saves check all related columns", () => {
  const profile = {
    id: "org", emailSenderName:"Example", onlineBookingEnabled:true,
    brandPrimaryColor:"#112233", brandSecondaryColor:"#445566", brandPalette:{primary:"#112233"}
  };
  assert.equal(settingsRequest(profile,profile),null);
  assert.deepEqual(settingsRequest(profile,{...profile,emailSenderName:"New"}), {
    emailSenderName:"New", _expected:{emailSenderName:"Example"}, _company:"org"
  });
  assert.deepEqual(settingsRequest(profile,{brandPrimaryColor:"#557799"})?._expected,{
    brandPrimaryColor:"#112233",brandSecondaryColor:"#445566",brandPalette:profile.brandPalette
  });
});

test("portal scheduling fails closed for expired or disabled sessions", async () => {
  for (const authenticated of [false,true]) {
    const { GET } = isolatedModule<typeof import("@/app/api/portal/slots/route")>(
      "src/app/api/portal/slots/route.ts", {
        "next/server": { NextResponse: Response },
        "@/lib/datetime/zoned": {},
        "@/lib/portal/auth": {
          requirePortalCustomer: async () => authenticated ? {company:{portalAllowSchedule:false}} : null,
          portalUnauthorizedResponse: () => new Response(null,{status:401}),
          portalForbiddenResponse: () => new Response(null,{status:403})
        },
        "@/lib/portal/scheduling": { getPortalAvailableSlots: () => assert.fail("no access") }
      });
    assert.equal((await GET()).status,authenticated ? 403 : 401);
  }
});

test("automatic deployments never invoke the legacy customer backfills", () => {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  assert.match(scripts["vercel-build"], /npm run db:deploy/);
  assert.doesNotMatch(scripts["vercel-build"] + scripts["db:deploy"], /backfill|db push|accept-data-loss/);
  assert.match(scripts["db:legacy-backfill"], /predeploy-backfill/);
  for (const file of ["ledger", "invoice_list", "estimate_list"]) {
    const filename = "prisma/review/" + file + ".sql";
    assert.ok(scripts["db:deploy"].includes(filename));
    const sql = readFileSync(filename, "utf8");
    assert.doesNotMatch(sql, /\b(?:DELETE|TRUNCATE|DROP)\b|UPDATE\s+"(?:Customer|Invoice|Estimate|Payment|Conversation|Campaign|Message)"/i);
    if (file !== "ledger") assert.match(sql, /CREATE INDEX CONCURRENTLY IF NOT EXISTS/);
  }
});
