import assert from "node:assert/strict";
import {test} from "node:test";
import {apply,costSummary,progress,type Command,type Work} from "./progress";
import {budgetSchema} from "./budget";

const minute=60000;
const job=():Work=>({option_id:"a",events:[],estimatingSeconds:1800,budget:budgetSchema.parse({
  rateCents:3000,tasks:[{id:"walkthrough",seconds:3600},{id:"estimate",seconds:3600},{id:"trench",seconds:5400}],
  parts:[{name:"Pipe",quantity:100,unitCost:1.5,unit:"ft"}],
})});
function add(w:Work,at:number,row:Omit<Command,"version">,by="lead",manager=false){
  w.events.push(apply(w,{...row,version:w.events.length},by,minute*at,manager));
}

test("one lead, one revision and one ordered step at a time",()=>{
  const w=job();
  assert.equal(progress(w,1).current,"trench");
  assert.throws(()=>add(w,1,{task:"walkthrough",action:"start",crew:1}));
  assert.throws(()=>add(w,1,{task:"trench",action:"complete"}));
  add(w,1,{task:"trench",action:"start",crew:2});
  assert.throws(()=>add(w,2,{task:"trench",action:"pause"},"second"));
  assert.throws(()=>apply(w,{version:0,action:"complete",task:"trench"},"lead",300000,false));
  assert.throws(()=>add(w,2,{task:"trench",action:"start",crew:2}));
  add(w,3,{task:"trench",action:"pause"},"mgr",true);
  add(w,4,{task:"trench",action:"start",crew:3},"second");
  assert.throws(()=>add(w,6,{task:"trench",action:"complete"}));
  add(w,6,{task:"trench",action:"complete"},"second");
  assert.equal(progress(w,minute*10).tasks[1].actualSeconds,600);
  assert.equal(progress(w,minute*10).current,"walkthrough");
});

test("crew changes are prospective, overnight pauses are excluded, office and field costs stay separate",()=>{
  const w=job();
  add(w,1,{task:"trench",action:"start",crew:2});
  add(w,31,{task:"trench",action:"resize",crew:3});
  add(w,41,{task:"trench",action:"pause"});
  assert.equal(progress(w,minute*1000).tasks[1].actualSeconds,5400);
  add(w,1441,{task:"trench",action:"start",crew:1});
  add(w,1471,{task:"trench",action:"complete"});
  add(w,1472,{task:"walkthrough",action:"start",crew:2});
  add(w,1502,{task:"walkthrough",action:"complete"});
  const parts=[{quantity:110,unitCost:1.5}];
  let p=progress(w,minute*1503);
  assert.ok(p.complete);
  const report=costSummary(w,p,parts);
  assert.equal(report.measured,3*3600);
  assert.equal(report.estimated,2.5*3600);
  assert.equal(report.total,22500);
  assert.equal(report.spent,25500);
  assert.equal(report.jobExpected,25500);
  assert.equal(report.jobActual,27000);
  assert.equal(report.difference,3000);
  assert.equal(costSummary(w,p,null).spent,null);
  assert.equal(costSummary(w,p,[{quantity:4,unitCost:null}]).spent,null);
  const fix={task:"trench",action:"correct",reason:"Late pause",hours:1.5} as const;
  assert.throws(()=>add(w,1504,fix));
  add(w,1504,fix,"mgr",true);
  w.estimatingSeconds=null;
  p=progress(w,minute*1505);
  const revised=costSummary(w,p,parts);
  assert.equal(revised.jobActual,null);
  assert.equal(revised.spent,24000);
  assert.equal(revised.corrections[0].by,"mgr");
});
