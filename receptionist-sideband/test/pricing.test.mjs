import test from "node:test";
import assert from "node:assert/strict";
import { priceInstruction } from "../dist/price-response.js";

test("only successful lookups supply a spoken price",()=>{
  for(const response of [null,{ok:false,data:{wording:"$75 to $150"}},{ok:true,data:{}},{ok:false,code:"TOOL_HTTP"}]){
    const instruction=priceInstruction(response);
    assert.match(instruction,/can't verify/);
    assert.doesNotMatch(instruction,/\d/);
  }
  assert.match(priceInstruction({ok:true,data:{wording:"The tune-up is $299."}}),/The tune-up is \$299\./);
});
