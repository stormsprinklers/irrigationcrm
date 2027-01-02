// Isolated route and activation tests. No database or Stripe connection.
const {test} = require("node:test");
const assert = require("node:assert/strict");
function stub(path, exports) {
  const id = require.resolve("../src/lib/" + path + ".ts");
  require.cache[id] = {id, filename:id, loaded:true, exports};
}
const user = {id:"tech", companyId:"co", role:"TECH"};
const customer = {id:"customer", name:"Test"};
const property = {id:"home", name:"Home"};
const template = {id:"frozen", sourceOptionId:"catalog", name:"Seasonal", durationType:"FIXED_TERM",
  durationYears:2, autoRenewDefault:false, termsText:"Test terms", basePrice:108, allowedBillingFrequencies:["MONTHLY","MULTI_YEAR_UPFRONT"],
  addons:[{id:"extra",price:12,name:"Inspection"}],visitTemplates:[{id:"spring",defaultMonth:4,visitTitle:"Startup"}]};
let eligible = true, row, session, checkoutCount = 0, receipts = 0, stops = 0;
const whereMatches = where => row && Object.entries(where).every(([k,v]) =>
  v && typeof v === "object" && "not" in v ? row[k] !== v.not :
  v && typeof v === "object" && "in" in v ? v.in.includes(row[k]) : row[k] === v);
const store = {
  $transaction: async fn => fn(store),
  customer: {findFirst: async () => customer},
  customerProperty: {findFirst: async ({where}) => where.id === property.id ? property : null},
  maintenancePlanTemplate: {findFirst: async () => template},
  maintenancePlanAddon: {count: async () => 1,findMany: async () => template.addons},
  maintenancePlanEnrollment: {
    create: async ({data}) => row = {id:"sale",customer,property,template,planVisits:[],billingPeriods:[],
      saleEstimateId:null,updatedAt:new Date(),startDate:new Date(),...data},
    findFirst: async ({where}) => whereMatches(where) ? row : null,
    findUnique: async ({where}) => whereMatches(where) ? row : null,
    findMany: async () => row ? [row] : [],
    update: async ({where,data}) => {
      assert.ok(whereMatches(where));
      return row = {...row,...data,updatedAt:new Date(+row.updatedAt + 1)};
    },
  },
  maintenancePlanVisit: {createMany: async ({data}) => row.planVisits.push(...data)},
  maintenancePlanBillingPeriod: {
    create: async ({data}) => { const p = {id:"period",...data}; row.billingPeriods.push(p); return p; },
    findFirst: async () => row.billingPeriods[0],
    update: async ({data}) => Object.assign(row.billingPeriods[0],data),
  },
  company: {findUnique: async () => ({id:"co"})},
  invoice: {count: async () => receipts, create: async () => ({id:"inv"+ ++receipts})},
};
const stripe = {
  checkout:{sessions:{
    create:async (params, options) => {
      assert.ok(options.idempotencyKey.endsWith(row.fieldCheckoutKey));
      checkoutCount++;
      return session = {id:"cs"+checkoutCount, status:"open",payment_status:"unpaid",currency:"usd",
        amount_total:params.line_items[0].price_data.unit_amount,mode:params.mode,metadata:params.metadata,
        customer:params.customer,url:"https://checkout.stripe.com/c/pay/fake"};
    }, retrieve:async () => session,
  }},
  subscriptions:{retrieve:async () => ({customer:"cus",status:"active",default_payment_method:"pm"}),
    update:async () => {stops++}},
  invoices:{retrieve:async () => ({customer:"cus",status:"paid",amount_paid:1000,
    lines:{data:[{period:{start:1800000000,end:1802678400}}]}})},
  paymentIntents:{retrieve:async () => ({customer:"cus",status:"succeeded",amount_received:24000,created:1800000000})},
};
stub("visits/queries",{nextInvoiceNumber:async()=>"INV-00001"});
stub("invoices/record-payment",{});
stub("prisma",{prisma:store});
stub("api-auth",{requireSessionUser:async()=>user,forbiddenResponse:()=>new Response(null,{status:403}),
  badRequestResponse:error=>Response.json({error},{status:400})});
stub("customers/stripe",{ensureStripeCustomer:async()=>"cus"});
stub("stripe/client",{getStripeClient:()=>stripe});
stub("maintenance-plans/feature",{requireCompanyMaintenancePlans:async()=>{}});
stub("maintenance-plans/options",{freezeOption:async()=>({copy:template,ids:new Map([["extra","extra"]])})});
stub("maintenance-plans/technician",{technicianPlanAccess:async(_,id)=>eligible && id==="customer",
  technicianEnrollment:e=>({id:e.id,status:e.status})});
const create = require("../src/app/api/maintenance-plans/enrollments/route.ts").POST;
const checkout = require("../src/app/api/maintenance-plans/enrollments/[id]/checkout/route.ts").POST;
const {settleFieldCheckout,checkoutPrice} = require("../src/lib/maintenance-plans/field-checkout.ts");
const call = (fn,body) => fn({json:async()=>body,nextUrl:{origin:"https://example.test"}},{params:Promise.resolve({id:"sale"})});
const choice = {customerId:"customer",propertyId:"home",templateId:"catalog",zoneCount:8,
  selectedAddonIds:["extra"],billingFrequency:"MONTHLY",amount:0.01,autoRenew:true};
test("field enrollment checks scope, property, seller and consent before checkout",async()=>{
  user.role="INSTALLER";
  assert.equal((await call(create,choice)).status,403);
  assert.equal((await call(checkout,{})).status,403);
  user.role="TECH"; eligible=false;
  assert.equal((await call(create,choice)).status,403);
  eligible=true;
  assert.equal((await call(create,{...choice,propertyId:"wrong"})).status,404);
  assert.equal((await call(create,choice)).status,201);
  assert.equal(row.autoRenew,false);
  const revision = row.updatedAt.toISOString();
  user.id="other";
  assert.equal((await call(checkout,{revision})).status,403);
  user.id="tech"; eligible=false;
  assert.equal((await call(checkout,{revision})).status,403);
  eligible=true;
  assert.equal((await call(checkout,{revision,signer:"Sam"})).status,400);
  assert.equal((await call(checkout,{revision,signer:" ",consent:true})).status,400);
  assert.equal((await call(checkout,{revision:"stale",signer:"Sam",consent:true})).status,409);
  assert.equal(checkoutCount,0);
});
test("unpaid or mismatched sessions never activate, retries reuse the signed checkout",async()=>{
  const signed = {revision:row.updatedAt.toISOString(),signer:"Sam",consent:true};
  assert.equal((await call(checkout,signed)).status,200);
  assert.equal((await call(checkout,signed)).status,200);
  assert.equal((await call(create,choice)).status,409);
  assert.equal(session.amount_total,1000);
  assert.equal(checkoutCount,1);
  assert.equal(row.agreementSigner,"Sam");
  assert.equal((await (await call(checkout,{checkOnly:true})).json()).active,false);
  await assert.rejects(settleFieldCheckout(session));
  for (const override of [{amount_total:1},{customer:"other"},{mode:"payment"},{currency:"cad"},{metadata:{}}])
    await assert.rejects(settleFieldCheckout({...session,status:"complete",payment_status:"paid",...override}));
  assert.equal(row.status,"DRAFT");
  assert.equal(row.planVisits.length,0);
});
test("paid subscription generates one receipt and visit even on replay",async()=>{
  Object.assign(session,{status:"complete",payment_status:"paid",subscription:"sub",invoice:"invoice"});
  await settleFieldCheckout(session);
  await settleFieldCheckout(session);
  assert.equal((await (await call(checkout,{checkOnly:true})).json()).active,true);
  assert.equal(row.status,"ACTIVE");
  assert.equal(stops,1);
  assert.equal(row.planVisits.length,1);
  assert.equal(row.billingPeriods[0].status,"PAID");
  assert.equal(receipts,1);
  assert.equal(row.stripeSubscriptionId,"sub");
  assert.deepEqual(checkoutPrice("QUARTERLY","Test",3000).recurring,{interval:"month",interval_count:3});
  assert.equal(checkoutPrice("ANNUAL","Test",12000).recurring.interval,"year");
});
test("upfront checkout charges the full term once without a subscription",async()=>{
  row=null;
  assert.equal((await call(create,{...choice,billingFrequency:"MULTI_YEAR_UPFRONT"})).status,201);
  await call(checkout,{revision:row.updatedAt.toISOString(),signer:"Sam",consent:true});
  assert.equal(session.amount_total,24000);
  Object.assign(session,{status:"complete",payment_status:"paid",payment_intent:"pi"});
  await settleFieldCheckout(session);
  assert.equal(row.nextBillingDate,null);
  assert.equal(row.billingPeriods[0].stripePaymentIntentId,"pi");
  assert.equal(receipts,2);
});
