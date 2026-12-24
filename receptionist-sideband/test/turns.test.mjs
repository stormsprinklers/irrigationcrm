import test from "node:test";
import assert from "node:assert/strict";
import { PilotTurns } from "../dist/turns.js";

test("short sign-offs and noise never select base pricing or a window",()=>{
  const turns=new PilotTurns();
  for(const text of ["Bye.","Bye-bye. ","","Uh...","[background noise]"]){
    turns.started(text);
    assert.equal(turns.accept(text,text),false);
  }
  for(const text of ["8","I don't know","No","Yes","Ten to noon"]){
    turns.started(text);
    assert.ok(turns.accept(text,text));
    assert.equal(turns.accept(text,text),false);
  }
});
test("late recognition does not start another reply",()=>{
  const turns=new PilotTurns();
  turns.started("a");
  turns.started("b");
  assert.equal(turns.accept("a","yes"),false);
  assert.ok(turns.accept("b","actually wait"));
});
