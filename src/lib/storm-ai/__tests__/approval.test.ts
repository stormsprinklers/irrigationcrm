import test from "node:test";
import assert from "node:assert/strict";
import { mock } from "node:test";

// Replace only server boundaries. The real route parses the decision, rechecks
// ownership and current data, then competes for the same single-use claim.
test("browser approvals reject tampering, stale records, cross-user requests and replay",async()=>{
  const actor={id:"staff",companyId:"org",role:"ADMIN"};
  const customer={name:"Example",phone:"+18005550100"};
  const row={id:"r",companyId:"org",userId:"staff",role:"ADMIN",operation:"send_sms",
    payload:{customerId:"c",body:"Hello"},snapshot:{customer:{...customer}},state:"pending",createdAt:new Date()};
  const matches=(q:Record<string,any>)=>Object.entries(q).every(([k,v])=>k==="createdAt"?row.createdAt>v.gt:row[k as keyof typeof row]===v);
  const db={
    company:{findUnique:async()=>({showStormAiFab:true})},
    customer:{findFirstOrThrow:async()=>customer},
    stormAiReview:{
      findFirst:async({where}:any)=>matches(where)?{...row}:null,
      updateMany:async({where,data}:any)=>{
        if(!matches(where))return {count:0};
        Object.assign(row,data);
        return {count:1};
      },
      update:async({data}:any)=>Object.assign(row,data)
    }
  };
  const dispatch=mock.fn(async()=>Response.json({ok:true}));
  const stubs = [["../../api-auth",{getSessionUser:async()=>actor}],["../../prisma",{prisma:db}],["../dispatch",{dispatch}]] as const;
  const saved = new Map();
  for(const [path,exports] of stubs){
    const key=require.resolve(path);
    saved.set(key,require.cache[key]);
    require.cache[key]={id:key,filename:key,loaded:true,exports} as NodeModule;
  }
  try {
    const {POST}=require("../../../app/api/storm-ai/review/route");
    const send=(extra={},headers={})=>POST(new Request("https://test.invalid/api/storm-ai/review",{
      method:"POST",headers:{"content-type":"application/json",origin:"https://test.invalid","sec-fetch-site":"same-origin",...headers},
      body:JSON.stringify({id:"r",action:"confirm",...extra})
    }));
    assert.equal((await send({},{authorization:"Bearer token"})).status,403);
    assert.equal((await send({},{origin:"https://elsewhere.invalid"})).status,403);
    assert.equal((await send({payload:{body:"replacement"}})).status,400);
    actor.id="other"; assert.equal((await send()).status,409); actor.id="staff";
    actor.companyId="other"; assert.equal((await send()).status,409); actor.companyId="org";
    actor.role="CSR"; assert.equal((await send()).status,409); actor.role="ADMIN";
    row.createdAt=new Date(0); assert.equal((await send()).status,409); row.createdAt=new Date();
    customer.phone="+18005550101"; assert.equal((await send()).status,409); customer.phone=row.snapshot.customer.phone;
    assert.equal(dispatch.mock.callCount(),0);
    const results=await Promise.all([send(),send()]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    assert.equal(dispatch.mock.callCount(),1);
    assert.equal(row.state,"accepted");
    row.state="pending";
    assert.equal((await send({action:"reject"})).status,200);
    assert.equal((await send()).status,409);
    assert.equal(dispatch.mock.callCount(),1);
  } finally {
    for(const [key,old] of saved) if(old) require.cache[key]=old; else delete require.cache[key];
  }
});
