import test from "node:test";
import assert from "node:assert/strict";
import { estimate, ranges, rehearsalPrompt, rehearsalTools, schemas, pilotTag } from "../pilot";
import { pilotMatches, simulate, type State } from "../pilot-service";

test("rehearsal requires both the tester and destination and an enabled node",()=>{
  const cfg={enabled:true,mode:pilotTag,number:"+18015550101",tester:"+18015550102"};
  assert.ok(pilotMatches(cfg,cfg.number,cfg.tester));
  assert.ok(!pilotMatches(cfg,cfg.number,cfg.number));
  assert.ok(!pilotMatches(cfg,cfg.tester,cfg.tester));
  assert.ok(!pilotMatches({...cfg,enabled:false},cfg.number,cfg.tester));
});
test("no phone flat rates, promotions or financial actions",()=>{
  for(const [service,[low,high]] of Object.entries(ranges)){
    assert.ok(low<high);
    assert.match(estimate(service).wording!,/roughly \$\d+ to \$\d+/i);
  }
  assert.ok(estimate("winterization").assessmentRequired);
  const p=rehearsalPrompt("Demo","America/Denver","Fee is $39.99\nSeasonal discount until September","Friendly");
  assert.doesNotMatch(p,/39\.99|September/);
  assert.deepEqual(Object.keys(rehearsalTools),["website_estimate","check_area","find_windows","verify_test_visit","prepare_visit","confirm_visit","request_help"]);
  assert.ok(schemas(rehearsalTools).every(t=>t.parameters.properties));
});
test("no changes without verification, fresh affirmative turn and single use proposal",async()=>{
  const s:State={pilot:true};
  const args={action:"cancel",issue:"test cancellation",authorized:true,attending:true};
  assert.ok("error" in await simulate(s,"prepare_visit",args,"test",0));
  await simulate(s,"verify_test_visit",{reference:"4721"},"test",1);
  await simulate(s,"prepare_visit",args,"test",2);
  const yes={proposalId:s.pending!.proposalId,confirmed:true};
  for(const [turn,reply] of [[2,"Yes"],[3,"No"],[4,"Yes, wait don't"]] as const){
    assert.ok("error" in await simulate(s,"confirm_visit",yes,"test",turn,reply));
    assert.ok(!s.cancelled);
  }
  await simulate(s,"confirm_visit",yes,"test",5,"Yes.");
  assert.ok(s.cancelled);
  assert.ok("error" in await simulate(s,"confirm_visit",yes,"test",6,"Yes."));
});
test("reject invented slots and unapproved bookings",async()=>{
  const s:State={pilot:true};
  const args={action:"book",windowId:"invalid",issue:"repair",attending:true,authorized:true};
  assert.ok("error" in await simulate(s,"prepare_visit",args,"test",1));
  await assert.rejects(simulate(s,"prepare_visit",{...args,authorized:false},"test",2));
});
