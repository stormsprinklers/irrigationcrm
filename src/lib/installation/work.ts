import {computeVisitWorkHours} from "@/lib/compensation/commission";
import type {Prisma} from "@prisma/client";
import {budgetSchema} from "./budget";
import {type Entry,type Work,progress,apply} from "./progress";

type DB=Prisma.TransactionClient;
export async function readWork(db:DB,company:string,id:string):Promise<Work|null>{
  const [row]=await db.$queryRaw<Work[]>`
    SELECT w.option_id,w.budget,w.events FROM radar_installation_work w
      JOIN "ScheduledJob" v ON v.id=w.visit_id AND v."companyId"=w.company_id
      WHERE w.visit_id=${id} AND w.company_id=${company}
    UNION ALL
    SELECT b.option_id,b.budget,'[]'::jsonb FROM "ScheduledJob" v
      JOIN "Estimate" e ON e.id=v."estimateId" AND e."companyId"=v."companyId" AND e."customerId"=v."customerId"
      JOIN radar_installation_budget b ON b.company_id=e."companyId" AND b.estimate_id=e.id AND b.option_id=e."selectedOptionId"
      WHERE v.id=${id} AND v."companyId"=${company} AND v.division='INSTALL' AND NOT v."isCallback"
        AND (e."propertyId" IS NULL OR v."propertyId"=e."propertyId")
        AND e.status IN ('APPROVED','CONVERTED')
        AND EXISTS (SELECT 1 FROM "EstimateLineItem" l JOIN "PriceBookItem" i ON l."priceBookItemId"=i.id
          WHERE l."estimateId"=e.id AND l."optionId"=b.option_id AND i.sku='INST-SYSTEM')
        AND NOT EXISTS (SELECT 1 FROM radar_installation_work WHERE visit_id=v.id)
    LIMIT 1`;
  if(!row)return null;
  const budget=budgetSchema.parse(row.budget);
  const {sourceVisitId,estimatorId}=budget;
  let estimatingSeconds:number|null=null;
  if(sourceVisitId && sourceVisitId!==id && estimatorId){
    const source=await db.visit.findFirst({where:{id:sourceVisitId,companyId:company,status:"COMPLETED"},select:{
      techTimeSegments:{where:{userId:estimatorId,category:"WORKING"},select:{startedAt:true,endedAt:true}},
      timeEvents:{where:{userId:estimatorId},select:{type:true,userId:true,occurredAt:true}},
    }});
    if(source){
      const segments=source.techTimeSegments;
      const tracked=segments.length && segments.every(s=>s.endedAt)
        ? segments.reduce((sum,s)=>sum+Math.max(0,s.endedAt!.getTime()-s.startedAt.getTime()),0)/1000
        : (computeVisitWorkHours(source.timeEvents).get(estimatorId)??0)*3600;
      if(tracked>0)estimatingSeconds=tracked;
    }
  }
  return {...row,budget,estimatingSeconds};
}

// Lock the visit first for both time-clock and checklist writes. Every mutation
// uses a server timestamp and the revision the crew actually saw.
export async function lockJob(db:DB,company:string,id:string){
  const [visit]=await db.$queryRaw<{status:string;estimateId:string|null}[]>`
    SELECT status::text,"estimateId" FROM "ScheduledJob" WHERE id=${id} AND "companyId"=${company} FOR UPDATE`;
  if(!visit)return null;
  const work=await readWork(db,company,id);
  return {work,status:visit.status};
}
export async function record(db:DB,company:string,id:string,work:Work,event:Entry){
  const events=JSON.stringify([...work.events,event]);
  await db.$executeRaw`INSERT INTO radar_installation_work(visit_id,company_id,option_id,budget,events)
    VALUES(${id},${company},${work.option_id},${JSON.stringify(work.budget)}::jsonb,${events}::jsonb)
    ON CONFLICT(visit_id) DO UPDATE SET events=excluded.events`;
}
export async function checkClock(db:DB,company:string,id:string,by:string,type:string,original:string){
  const job=await lockJob(db,company,id);
  if(!job?.work)return;
  if(job.status!==original)return "Visit changed. Refresh before continuing.";
  const now=Date.now(),work=job.work,p=progress(work,now);
  if(type==="FINISH"&&!p.complete)return "Complete the installation checklist before finishing this visit.";
  const active=p.tasks.find(t=>t.running);
  if(active && (type==="PAUSE"||type==="EN_ROUTE")){
    await record(db,company,id,work,apply(work,{task:active.id,version:p.version,action:"pause"},by,now,true));
  }
}
