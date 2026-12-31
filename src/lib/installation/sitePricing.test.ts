import assert from "node:assert/strict";
import {test} from "node:test";
import {budgetSchema,matchesSitePricing,siteAllowances} from "./budget";
import {priceSite,defaultSiteRules,siteSeconds,siteKeys} from "./sitePricing";
import {progress,costSummary,type Work} from "./progress";

const lines=priceSite(siteKeys.map(id=>({id,sqft:1000})),defaultSiteRules);
const services=lines.map(({id,cents})=>({code:id,cents}));
const budget=budgetSchema.parse({rateCents:3000,parts:[{name:"Pipe",unit:"ft",unitCost:1,quantity:100}],
  tasks:[{id:"estimate",seconds:3600},{id:"walkthrough",seconds:7200},
    ...lines.map(({id,site})=>({id,site,seconds:siteSeconds(site,3000)}))]});

test("service prices, measured tasks, unit costs and man-hours must agree on import",()=>{
  assert.ok(matchesSitePricing(budget,services,defaultSiteRules));
  assert.ok(!matchesSitePricing(budget,services.slice(1),defaultSiteRules));
  assert.ok(!matchesSitePricing({...budget,rateCents:3100},services,defaultSiteRules));
  assert.ok(!matchesSitePricing(budget,services,{...defaultSiteRules,sod:{...defaultSiteRules.sod,minimum:2200}}));
  assert.ok(!matchesSitePricing(budget,services,{...defaultSiteRules,grade:{...defaultSiteRules.grade,equipment:0}}));
  assert.ok(!matchesSitePricing(budget,[...services.slice(0,2),{code:"sod",cents:125000}],defaultSiteRules));
  assert.equal(budget.tasks.find(t=>t.id==="grade")!.seconds,30600);
  assert.ok(!budgetSchema.safeParse({...budget,tasks:[...budget.tasks,{id:"pipe",seconds:0,site:lines[0].site}]}).success);
});
test("crew view has no unit costs, closeout separates actual equipment and materials, and budgets never reprice",()=>{
  const work:Work={budget,events:[],option_id:"id",estimatingSeconds:3600};
  const job=progress(work,1000);
  assert.deepEqual(job.tasks.map(t=>t.id),["estimate","grade","soil","sod","walkthrough"]);
  assert.doesNotMatch(JSON.stringify(job),/materials|equipment|rateCents|minimum|sqft/);
  const allowances=siteAllowances(budget);
  assert.equal(allowances.length,4);
  const before=costSummary(work,job,null);
  assert.equal(before.material,86100);
  assert.equal(before.equipment,127900);
  assert.equal(before.expected,62500);
  assert.equal(before.total,276500);
  assert.equal(before.jobExpected,279500);
  assert.equal(before.jobActual,null);
  const completed={...job,complete:true,tasks:job.tasks.map(t=>({...t,done:true,actualSeconds:t.expectedSeconds}))};
  const after=costSummary(work,completed,[...budget.parts,...allowances.map(row=>row.id==="site-equipment-grade"?{...row,quantity:900}:row)]);
  assert.equal(after.used,86100);
  assert.equal(after.equipmentUsed,117610);
  assert.equal(after.difference,-10290);
  assert.equal(after.landscape[0].total,118110);
  assert.equal(after.landscape[1].total,74800);
  assert.equal(after.landscape[2].total,57300);
  assert.equal(after.jobActual,269210);
});
