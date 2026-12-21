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
  let duplicate = false;
  let companyName = "Example";
  const db={
    user:{findFirst:async({where}:any)=>{
      assert.equal(where.companyId,"org");
      assert.equal(where.email.equals,"jane@example.com");
      return duplicate ? {id:"existing"} : null;
    }},
    company:{findUnique:async()=>({showStormAiFab:true}),findUniqueOrThrow:async()=>({
      name:companyName,
    })},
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
  const dispatch=mock.fn(async (operation:string,_fields:Record<string,unknown>)=>
    Response.json({ok:true,setupEmailSent:operation !== "create_employee"}));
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
    row.state="pending";
    row.operation="record_payment";
    assert.equal((await send()).status,409);
    assert.equal(dispatch.mock.callCount(),1);
    const {reviewDetails}=require("../reviews");
    const staff={firstName:"Jane",lastName:"Smith",role:"TECH",email:"Jane@example.com"};
    const details=await reviewDetails(actor,"create_employee",staff);
    assert.equal(details.snapshot.employee.compensation,undefined);
    assert.equal(details.snapshot.employee.setupEmail,"jane@example.com");
    assert.equal(details.snapshot.employee.division,"SERVICE");
    Object.assign(row,{...details,operation:"create_employee",state:"pending"});
    actor.role="MANAGER"; row.role="MANAGER";
    assert.equal((await send()).status,409);
    actor.role="ADMIN"; row.role="ADMIN";
    duplicate=true;
    assert.equal((await send()).status,409);
    duplicate=false; companyName="Other";
    assert.equal((await send()).status,409);
    assert.equal(dispatch.mock.callCount(),1);
    companyName="Example";
    const created=await send();
    assert.equal(created.status,200);
    assert.match((await created.json()).warning,/Setup email failed/);
    assert.equal(row.state,"setup_email_failed");
    assert.equal((await send()).status,409);
    assert.equal(dispatch.mock.callCount(),2);
    assert.equal(dispatch.mock.calls[1].arguments[1].hourlyRate,undefined);
  } finally {
    for(const [key,old] of saved) if(old) require.cache[key]=old; else delete require.cache[key];
  }
});
