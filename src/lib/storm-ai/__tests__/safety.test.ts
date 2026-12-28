import { test } from "node:test";
import assert from "node:assert/strict";
import {allowedOperation, operations, parseOperation, parseBulk} from "../operations";
import {canUseStormAiTool} from "../permissions";
import {reconcile, repeated} from "../admin-reports";

const staff=["create_employee","archive_employee","edit_employee","change_staff_role","set_availability",
  "decide_time_off","resend_setup","area_membership","crew_membership"];
test("changes are closed to all but explicitly approved operations",()=>{
  assert.deepEqual(Object.keys(operations).sort(),[...staff,"create_customer","update_customer","book_job",
    "reschedule","assign","cancel","add_note","create_task","send_sms","send_email","call_customer","google_post"].sort());
  for(const role of ["ADMIN","MANAGER","CSR","TECH","INSTALLER","UNKNOWN"]) {
    for(const op of ["record_payment","issue_refund","charge_card","create_invoice","send_invoice",
      "remind_invoice","create_estimate","send_estimate","update_price","enroll_plan","log_service",
      "void_invoice","apply_discount","edit_timesheet","set_pay","delete_user","reset_password","disable_mfa"]) {
      assert.equal(allowedOperation(role,op),false);
      assert.equal(canUseStormAiTool(role,"propose_"+op),false);
      assert.throws(()=>parseBulk(role,{operation:op,items:[{},{}]}));
    }
    for(const op of staff) assert.equal(allowedOperation(role,op),role==="ADMIN");
    assert.equal(allowedOperation(role,"google_post"),role==="ADMIN");
    assert.equal(canUseStormAiTool(role,"admin_report"),role==="ADMIN");
    assert.equal(canUseStormAiTool(role,"propose_bulk"),role==="ADMIN");
  }
});
test("bulk items use strict single action validation",()=>{
  const items=[{employeeId:"one",role:"MANAGER"},{employeeId:"two",role:"TECH"}];
  const batch={operation:"change_staff_role",items};
  assert.equal(parseBulk("ADMIN",batch).items.length,2);
  assert.throws(()=>parseBulk("MANAGER",batch));
  for(const extra of [{role:"ADMIN"},{hourlyRate:25},{email:"other@example.com"},{employeeId:"one"},{password:"x"},{confirm:true}])
    assert.throws(()=>parseBulk("ADMIN",{...batch,items:[items[0],{...items[1],...extra}]}));
  assert.throws(()=>parseOperation("ADMIN","set_availability",{employeeId:"x",weekdays:"113",startTime:"13:00",endTime:"10:00"}));
});
test("review refund gaps and retained funds without assuming collectible debt",()=>{
  const payments=[{amount:134.47,refundedAt:null,stripeRefundId:"example"}];
  assert.deepEqual(reconcile(209.47,"PARTIAL",payments),{net:134.47,balance:75,refunded:true,review:true});
  assert.equal(reconcile(209.47,"VOID",payments).balance,0);
  assert.equal(reconcile(209.47,"VOID",payments).review,true);
  assert.equal(reconcile(134.47,"PAID",payments).review,false);
  assert.deepEqual(repeated(["a","b","a",""],n=>[n]),[["a","a"]]);
});
