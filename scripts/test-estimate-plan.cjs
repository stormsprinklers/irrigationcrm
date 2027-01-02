// Run with node --import tsx --test scripts/test-estimate-plan.cjs in a separate process.
const assert = require("node:assert/strict");
const {test} = require("node:test");
const {Prisma} = require("@prisma/client");
const user = {id:"tech", companyId:"company", role:"TECH"};
const estimate = {id:"draft", status:"DRAFT", customerId:"customer", propertyId:"property", planOffer:null, updatedAt:new Date()};
const plan = {id:"season", name:"Seasonal", includedZones:8, extraZonePrice:2.5, basePrice:100, durationYears:3,
  allowedBillingFrequencies:["MONTHLY","ANNUAL","MULTI_YEAR_UPFRONT"], updatedAt:new Date(), autoRenewDefault:true};
let eligible = true;
function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = {id, filename:id, loaded:true, exports};
}
const failure = message => Response.json({error:message},{status:400});
stub("../src/lib/api-auth.ts", {requireSessionUser:async()=>user, forbiddenResponse:()=>new Response(null,{status:403}), badRequestResponse:failure});
stub("../src/lib/maintenance-plans/feature.ts", {requireCompanyMaintenancePlans:async()=>{}});
stub("../src/lib/field/access.ts", {canAccessFieldCustomerComms:async(_,customer)=>eligible && customer==="customer"});
stub("../src/lib/prisma.ts", {prisma:{
  estimate:{
    findFirst:async({where})=>where.companyId==="company" && where.id==="draft" ? estimate : null,
    update:async({data})=>{
      assert.deepEqual(Object.keys(data),["planOffer"]);
      estimate.planOffer=data.planOffer===Prisma.DbNull?null:data.planOffer;
    },
  },
  maintenancePlanTemplate:{
    findMany:async({where})=>{assert.deepEqual(where,{companyId:"company",active:true,sourceOptionId:null});return [plan]},
    findFirst:async({where})=>where.id===plan.id?plan:null,
  },
}});
const route = require("../src/app/api/estimates/[id]/plan/route.ts");
const ctx = {params:Promise.resolve({id:"draft"})};
const read = ()=>route.GET(new Request("https://example.test"),ctx);
const save = data=>route.POST(new Request("https://example.test",{method:"POST",body:JSON.stringify(data)}),ctx);
test("plan recommendations, replacement and removal use separate billing and enforce access",async()=>{
  assert.equal((await (await read()).json()).plans[0].name,"Seasonal");
  const body={id:plan.id,zones:12,frequency:"MONTHLY"};
  assert.equal((await save(body)).status,200);
  assert.equal((await (await read()).json()).offer.amount,9.17);
  assert.equal((await save({...body,frequency:"MULTI_YEAR_UPFRONT"})).status,200);
  assert.equal(estimate.planOffer.amount,330);
  assert.equal((await save({...body,frequency:"QUARTERLY"})).status,400);
  assert.equal((await save({remove:true})).status,200);
  assert.equal(estimate.planOffer,null);
  estimate.status="APPROVED";
  assert.equal((await save(body)).status,400);
  estimate.status="DRAFT";
  eligible=false;
  assert.equal((await read()).status,403);
  assert.equal((await save(body)).status,403);
  eligible=true;
  user.role="INSTALLER";
  assert.equal((await read()).status,403);
  assert.equal((await save(body)).status,403);
});
