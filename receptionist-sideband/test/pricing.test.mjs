import test from "node:test";
import assert from "node:assert/strict";
import { priceInstruction } from "../dist/price-response.js";

test("only successful lookups supply a spoken price",()=>{
  for(const response of [null,{ok:false,data:{wording:"$75 to $150"}},{ok:true,data:{}},{ok:false,code:"TOOL_HTTP"}]){
    const instruction=priceInstruction(response);
    assert.match(instruction,/can't verify/);
    assert.doesNotMatch(instruction,/\d/);
  }
  assert.match(priceInstruction({ok:true,data:{wording:"The tune-up is $299."}}),/The tune-up is two ninety nine\./);
});

test("offer openings after a quote, wait when a question is pending",()=>{
  const say=wording=>priceInstruction({ok:true,data:{wording}});
  for(const [amount,spoken] of [["$199","one ninety nine"],["$250 to $400","two fifty to four hundred"],["$5250 to $9500","fifty two fifty to ninety five hundred"],["$99 to $149","ninety nine to one forty nine"]]){
    assert.ok(say(amount).endsWith(spoken));
    assert.match(say(amount),/check openings/);
  }
  assert.doesNotMatch(say("$299. How many zones?"),/check openings/);
});
