import assert from "node:assert/strict";
import {test} from "node:test";
import {targetCost} from "../src/lib/price-book/target";
import {materialReview,validateReport} from "../src/lib/visits/material-report";

test("target uses hourly cost, direct expenses and extended material costs",()=>{
  assert.equal(targetCost(.5,42.86,10,[]).total,31.43);
  assert.equal(targetCost(.5,50,10,[{quantity:2,cost:4}]).total,43);
  assert.equal(targetCost(1,null,0,[]).total,null);
  assert.equal(targetCost(1,40,0,[{quantity:1,cost:null}]).total,null);
});

test("aggregate, amend and validate a visit with server-side pricing",async()=>{
  const category={companyId:"storm"};
  const lineItems=[
    {quantity:2,priceBookItem:{category,type:"SERVICE",serviceMaterials:[{materialItemId:"a",quantity:1.5}]}},
    {quantity:1,priceBookItem:{category,type:"MATERIAL",id:"a",serviceMaterials:[]}}
  ];
  const db={visit:{findFirstOrThrow:async()=>({lineItems})},
    priceBookItem:{findMany:async()=>[{name:"A",id:"a",unitCost:7},{name:"B",id:"b",unitCost:null}]}};
  const r=await materialReview(db as unknown as Parameters<typeof materialReview>[0],"storm","visit");
  assert.equal(r.expected[0].quantity,4);
  const base={version:r.version,confirmed:true,items:[]};
  assert.deepEqual(validateReport(r,base)?.actual,[]);
  assert.equal(validateReport(r,undefined),null);
  assert.equal(validateReport(r,{...base,confirmed:false}),null);
  assert.equal(validateReport(r,{...base,version:"old"}),null);
  const a={id:"a",quantity:2.5,unitCost:100};
  for(const items of [[a,a],[{...a,id:"foreign"}],[{...a,quantity:-1}],[{...a,quantity:Infinity}]]){
    assert.equal(validateReport(r,{...base,items}),null);
  }
  const report=validateReport(r,{...base,items:[a,{id:"b",quantity:1}]});
  assert.equal(report?.actual[0].unitCost,7);
  assert.equal(report?.actual[0].quantity,2.5);
  assert.equal(report?.actual[1].unitCost,null);
});
