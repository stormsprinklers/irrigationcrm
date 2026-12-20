import test from "node:test";
import assert from "node:assert/strict";
import { agentBookingReport } from "../agent-bookings";

test("isolates agent links, bookings, invoice revenue and period boundaries",async()=>{
  const event=(agentSource:string,ref:string,jobId?:string)=>({
    externalId:jobId?"booking-completed:"+jobId:"agent-prepared:"+ref,
    eventType:jobId?"BOOKING_COMPLETED":"AGENT_PREPARED",sessionId:ref,
    metadata:{agentSource,agentIntent:ref,...(jobId==="A"?{visitId:jobId}:{jobId})}
  });
  const report=await agentBookingReport("storm",[
    event("muse","1"),event("muse","1"),event("muse","2"),event("muse","1","A"),event("muse","1","A"),
    event("dot","3","B"),event("other","4"),{...event("dot","5","C"),externalId:"browser-event"},
    {...event("dot","6","D"),sessionId:"wrong"},event("search","7","E")
  ],async(company,jobs)=>{
    assert.equal(company,"storm");assert.deepEqual(jobs,["A","B"]);
    return {visits:[{hcpId:"A",localId:"V"}],invoices:[
      {id:"1",visitId:"V",total:"39.99"},{id:"1",visitId:"V",total:"39.99"},{id:"2",visitId:"V",total:"150.01"}]};
  });
  assert.deepEqual(report,[
    {source:"muse",prepared:2,bookings:1,matched:1,paidCents:19000,conversion:50},
    {source:"dot",prepared:0,bookings:1,matched:0,paidCents:0,conversion:null},
    {source:"other",prepared:1,bookings:0,matched:0,paidCents:0,conversion:0}
  ]);
});
