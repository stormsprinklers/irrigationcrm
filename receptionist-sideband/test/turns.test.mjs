import test from "node:test";
import assert from "node:assert/strict";
import { callerAudio, PilotTurns } from "../dist/turns.js";

test("higher speech threshold and noise reduction are limited to the private line",()=>{
  const pilot=callerAudio(true),normal=callerAudio(false);
  assert.equal(pilot.noise_reduction.type,"near_field");
  assert.ok(pilot.turn_detection.threshold>normal.turn_detection.threshold);
  assert.ok(pilot.turn_detection.prefix_padding_ms>normal.turn_detection.prefix_padding_ms);
  assert.equal(pilot.turn_detection.create_response,false);
  assert.equal(normal.noise_reduction,undefined);
  assert.equal(normal.turn_detection.create_response,true);
  assert.equal(normal.turn_detection.threshold,0.6);
});

test("short sign-offs and noise never select base pricing or a window",()=>{
  const turns=new PilotTurns();
  for(const text of ["Bye.","Bye-bye. ","","Uh...","[background noise]"]){
    turns.started(text);
    assert.equal(turns.accept(text,text),false);
  }
  for(const text of ["8","Eight.","I don't know","No","Yes","Ten to noon"]){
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
