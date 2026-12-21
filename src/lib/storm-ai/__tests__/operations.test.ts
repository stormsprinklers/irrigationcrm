import test from "node:test";
import assert from "node:assert/strict";
import { canUseStormAiTool, stormAiToolsForRole } from "../permissions";
import { hasStormAiAccess } from "../access";
import { operations, parseOperation, proposalTools } from "../operations";
import { routeOrder } from "../route-order";

test("unlisted roles cannot open Storm AI or invoke any tools",()=>{
  for(const role of ["","SALES","AFFILIATE","BULB_PREP","admin","UNKNOWN","constructor"]) {
    assert.equal(hasStormAiAccess(role),false);
    assert.deepEqual(stormAiToolsForRole(role),[]);
    assert.equal(canUseStormAiTool(role,"get_invoice"),false);
  }
});
test("no role can approve with a model tool",()=>{
  for(const role of ["ADMIN","MANAGER","CSR","TECH","INSTALLER"]) {
    for(const name of ["confirm","execute","propose_confirm","approve","propose_constructor","send_sms"])
      assert.equal(canUseStormAiTool(role,name),false);
    const proposals=stormAiToolsForRole(role).filter(t=>t.function.name.startsWith("propose_"));
    assert.ok(proposals.length);
    if (["TECH","INSTALLER"].includes(role)) assert.deepEqual(proposals.map(t=>t.function.name),["propose_add_note"]);
    for(const tool of proposals) assert.equal(tool.function.parameters.additionalProperties,false);
  }
  assert.equal(proposalTools.length,Object.keys(operations).length);
});
test("reject role violations, unreviewed fields, malformed payments and invalid moves",()=>{
  assert.throws(()=>parseOperation("CSR","record_payment",{visitId:"v",amount:25,method:"CASH"}));
  assert.throws(()=>parseOperation("ADMIN","send_sms",{customerId:"c",body:"hello",to:"+18005551212"}));
  assert.throws(()=>parseOperation("ADMIN","create_invoice",{visitId:"v",send:true}));
  assert.throws(()=>parseOperation("ADMIN","record_payment",{visitId:"v",amount:0,method:"CASH"}));
  assert.throws(()=>parseOperation("CSR","reschedule",{visitId:"v",startAt:"2026-12-22T15:00:00Z",endAt:"2026-12-22T13:00:00Z"}));
  assert.deepEqual(parseOperation("CSR","send_sms",{customerId:"c",body:"hello"}),{customerId:"c",body:"hello"});
});
test("only admins can propose staff accounts with explicit roles and no compensation writes", () => {
  const staff = {firstName:"Jane",lastName:"Smith",role:"TECH",email:"Jane@example.com"};
  for (const role of ["MANAGER","CSR","TECH","INSTALLER","SALES","MARKETER","SOCIAL_MEDIA_MANAGER","BULB_PREP","AFFILIATE","unknown"]) {
    assert.equal(canUseStormAiTool(role,"propose_create_employee"),false);
    assert.throws(()=>parseOperation(role,"create_employee",staff));
  }
  assert.ok(stormAiToolsForRole("ADMIN").some(t=>t.function.name==="propose_create_employee"));
  const parse = (fields:object)=>parseOperation("ADMIN","create_employee",{...staff,...fields});
  assert.deepEqual(parse({}),{...staff,email:"jane@example.com"});
  assert.throws(()=>parse({hourlyRate:25}));
  for (const invalid of [{role:undefined},{email:"bad"},{role:"AFFILIATE"},{password:"no"},
    {companyId:"other"},{payType:"SALARY"},{payType:"HYBRID",hourlyRate:25},
    {payType:"COMMISSION",commissionPercent:101},{confirm:true}]) assert.throws(()=>parse(invalid));
});

test("route suggestions preserve the first stop and bound search",()=>{
  const stops=[0,3,1,2].map(longitude=>({id:String(longitude),latitude:0,longitude}));
  assert.deepEqual(routeOrder(stops).order,["0","1","2","3"]);
  assert.throws(()=>routeOrder(Array(13).fill(stops[0])));
});
