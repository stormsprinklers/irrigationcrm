import {test} from "node:test";
import assert from "node:assert/strict";
import type {Prisma} from "@prisma/client";
import {checkClock,readWork} from "./work";
import {progress} from "./progress";

function setup(){
  const at=Date.now()-60000;
  const work={option_id:"example",budget:{
    rateCents:3000,sourceVisitId:"initial",estimatorId:"employee",
    tasks:[{id:"estimate",seconds:3600},{id:"walkthrough",seconds:1200}],
    parts:[{name:"pipe",unit:"ft",quantity:1,unitCost:0.5}],
  },events:[{action:"start",at,task:"walkthrough",crew:3,by:"lead",version:0}]};
  const techTimeSegments:{startedAt:Date;endedAt:Date}[]=[];
  const timeEvents=["START","PAUSE","RESUME","FINISH"].map((type,i)=>({type,userId:"employee",occurredAt:new Date(i*15*60000)}));
  const db={
    $queryRaw:async (parts:string[])=>parts.join("").includes("FOR UPDATE")?[{status:"IN_PROGRESS"}]:[work],
    visit:{findFirst:async(args:{where:{id:string;companyId:string};select:{timeEvents:{where:{userId:string}}}})=>{
      assert.equal(args.where.id,"initial");assert.equal(args.where.companyId,"company");
      assert.equal(args.select.timeEvents.where.userId,"employee");
      return {techTimeSegments,timeEvents};
    }},
    $executeRaw:async (_:string[],...args:string[])=>{work.events=JSON.parse(args[4]);return 1;},
  } as unknown as Prisma.TransactionClient;
  return {db,techTimeSegments,timeEvents,work};
}
test("original estimate visit excludes breaks, prefers working segments and never counts both",async()=>{
  const {db,timeEvents,techTimeSegments}=setup();
  const get=async()=> (await readWork(db,"company","install"))!.estimatingSeconds;
  assert.equal(await get(),1800);
  techTimeSegments.push({startedAt:new Date(0),endedAt:new Date(2500000)});
  assert.equal(await get(),2500);
  techTimeSegments.length=0;timeEvents.length=0;
  assert.equal(await get(),null);
});
test("finish is blocked and a visit pause safely pauses a running crew timer",async()=>{
  const {db}=setup();
  assert.match((await checkClock(db,"company","install","lead","FINISH","IN_PROGRESS"))!,/checklist/);
  assert.equal(await checkClock(db,"company","install","lead","PAUSE","IN_PROGRESS"),undefined);
  const after=progress((await readWork(db,"company","install"))!,Date.now()+3600000);
  assert.equal(after.tasks[1].running,false);
  assert.ok(after.tasks[1].actualSeconds!>=180 && after.tasks[1].actualSeconds!<200);
});
