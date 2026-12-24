import test from "node:test";
import assert from "node:assert/strict";
import { cityZips, estimate, ranges, rehearsalPrompt, rehearsalTools, schemas, pilotTag } from "../pilot";
import { pilotMatches, simulate, windowWording, spokenSlot, canOfferDay, type State } from "../pilot-service";

test("read the date once and stop after asking for a choice",()=>{
  const text=windowWording(["8:00 AM – 10:00 AM","10:00 AM – 12:00 PM"].map(time=>({label:"Monday the twenty-eighth · "+time})));
  assert.equal(text,"Monday the twenty-eighth 8 AM to 10 AM or 10 AM to 12 PM. What time works best for you?");
});

test("offer distinct local days unless requested and say weekday plus ordinal",()=>{
  const days=new Set(["2026-12-28"]);
  assert.equal(canOfferDay(days,"2026-12-28"),false);
  assert.equal(canOfferDay(days,"2026-12-29"),true);
  assert.equal(canOfferDay(days,"2026-12-28","2026-12-28"),true);
  const label=spokenSlot(new Date("2026-03-04T15:00Z"),new Date("2026-03-04T17:00Z"),"America/Denver");
  assert.equal(windowWording([{label}]),"Wednesday the fourth 8 AM to 10 AM. Does that work for you?");
});

test("a new booking needs the street and both names but no ZIP",async()=>{
  const s:State={pilot:true,city:"Provo",options:[{windowId:"a",label:"Monday",startAt:"a",endAt:"b"}]};
  const a={action:"book",issue:"tune-up",windowId:"a",authorized:true,attending:true};
  const contact={firstName:"Alex",lastName:"Example",streetAddress:"123 Demo St"};
  for(const field of Object.keys(contact)){
    assert.ok("error" in await simulate(s,"prepare_visit",{...a,...contact,[field]:undefined},"test",1));
    assert.ok(!s.pending);
  }
  await simulate(s,"prepare_visit",{...a,...contact},"test",1);
  assert.deepEqual(s.contact,{...contact,city:"Provo"});
  assert.ok(s.pending);
});

test("rehearsal requires both the tester and destination and an enabled node",()=>{
  const cfg={enabled:true,mode:pilotTag,number:"+18015550101",tester:"+18015550102"};
  assert.ok(pilotMatches(cfg,cfg.number,cfg.tester));
  assert.ok(!pilotMatches(cfg,cfg.number,cfg.number));
  assert.ok(!pilotMatches(cfg,cfg.tester,cfg.tester));
  assert.ok(!pilotMatches({...cfg,enabled:false},cfg.number,cfg.tester));
});
test("city lookup works without a ZIP and does not guess a city",()=>{
  assert.ok(cityZips(" Provo, UT ").includes("84604"));
  assert.ok(cityZips("Orem").includes("84058"));
  assert.deepEqual(cityZips("Pro"),[]);
  assert.deepEqual(rehearsalTools.check_area.parse({city:"Provo"}),{city:"Provo"});
});
test("seasonal prices follow the published zone thresholds",async()=>{
  for(const [service,zones,price] of [["tune_up",1,299],["tune_up",8,299],["tune_up",9,324],["winterization",10,199],["winterization",12,229]] as const){
    const result=await simulate({pilot:true},"website_estimate",{service,zones},"test",0);
    assert.ok("wording" in result && result.wording?.includes("$"+price+"."));
  }
  assert.match(estimate("tune_up").wording,/\$299.*8 zones.*\$25/);
  assert.match(estimate("winterization").wording,/\$199.*10 zones.*\$15/);
  assert.doesNotMatch(estimate("other").wording,/\d/);
  assert.throws(()=>rehearsalTools.website_estimate.parse({service:"tune_up",zones:-1}));
});
test("repairs stay ranges, no promotions or financial actions",()=>{
  for(const [service,[low,high]] of Object.entries(ranges)){
    assert.ok(low<high);
    assert.match(estimate(service).wording!,/roughly \$\d+ to \$\d+/i);
  }
  assert.ok(estimate("unknown").assessmentRequired);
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
