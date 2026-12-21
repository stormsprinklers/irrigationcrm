import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";
import { reportInput } from "./report-input";
import { miles } from "./route-order";
import { actionTarget } from "./action-log";

export function reconcile(total:number, status:string, payments:{amount:unknown;refundedAt:Date|null;stripeRefundId:string|null}[]) {
  const net=payments.reduce((n,p)=>n+(p.refundedAt?0:Math.round(Number(p.amount)*100)),0);
  const gap=Math.round(total*100)-net;
  const refunded=payments.some(p=>p.refundedAt || p.stripeRefundId);
  const closed=["PAID","VOID","REFUNDED"].includes(status);
  return {net:net/100,balance:closed?0:Math.max(0,gap)/100,refunded,
    review:status==="VOID" || status==="REFUNDED"?net!==0:status==="PAID"?gap!==0:gap<=0 || refunded};
}

export function repeated<T>(items:T[],keys:(item:T)=>string[]) {
  const groups=new Map<string,T[]>();
  for(const item of items) for(const key of keys(item)) if(key) {
    const group=groups.get(key)??[];
    group.push(item);
    groups.set(key,group);
  }
  return [...groups.values()].filter(g=>g.length>1);
}

export async function adminReport(user:SessionUser,input:unknown) {
  if(user.role!=="ADMIN" || user.trueRole) throw Error("Forbidden");
  const a=reportInput.parse(input);
  const companyId=user.companyId;
  const date={gte:a.from?new Date(a.from):undefined,lt:a.until?new Date(a.until):undefined};
  if(date.gte && date.lt && date.gte>=date.lt) throw Error("Invalid range");
  const customerId=a.customerIds?{in:a.customerIds}:undefined;
  const userId=a.employeeIds?{in:a.employeeIds}:undefined;
  const name=a.search?{contains:a.search,mode:"insensitive" as const}:undefined;
  const offset=a.offset??0;
  function page<T>(rows:T[],note="",limited=false) {
    return {report:a.report,note,limited,nextOffset:rows.length>offset+8?offset+8:null,rows:rows.slice(offset,offset+8)};
  }
  const customer={select:{id:true,name:true}};
  const orderBy={id:"asc" as const};
  const take=2001;
  const before=Date.now()-(a.olderThanDays??0)*86400000;
  switch(a.report) {
    case "staff":
    case "compensation": {
      const rows=await prisma.user.findMany({where:{companyId,systemKind:null,id:userId,name},orderBy,take,
        select:{id:true,name:true,role:true,status:true,title:true,division:true,...(a.report==="compensation"?
          {hourlyRate:true,commissionPercent:true,annualSalary:true,payType:true}:
          {email:true,crewMemberships:{select:{crewId:true}},serviceAreas:{select:{serviceAreaId:true}},
            workScheduleDays:{select:{dayOfWeek:true,isWorking:true,startTime:true,endTime:true}}})}});
      return page(rows,"An empty work schedule uses company defaults.",rows.length===take);
    }
    case "crews":return page(await prisma.crew.findMany({where:{companyId,name},orderBy,select:{id:true,name:true,division:true}}));
    case "areas":return page(await prisma.serviceArea.findMany({where:{companyId,name},orderBy,select:{id:true,name:true}}));
    case "time_off":return page(await prisma.timeOffRequest.findMany({where:{companyId,userId,startAt:date,status:"PENDING"},
      orderBy,select:{id:true,userId:true,user:{select:{name:true}},startAt:true,endAt:true,type:true,status:true}}));
    case "timesheets":
    case "clock_anomalies": {
      const shifts=await prisma.timeClockEntry.findMany({where:{companyId,userId,clockInAt:date},
        orderBy:[{clockInAt:"desc"},orderBy],take,select:{id:true,userId:true,user:{select:{name:true}},clockInAt:true,clockOutAt:true}});
      const rows=shifts.map(s=>({...s,hours:Math.round(((s.clockOutAt?.getTime()??Date.now())-s.clockInAt.getTime())/36000)/100}));
      return page(rows.filter(s=>a.report==="timesheets" || !s.clockOutAt || s.hours<0 || s.hours>(a.longShiftHours??12)),
        "Open shifts include current shifts. Hours through now. Verify before manual corrections.",shifts.length===take);
    }
    case "invoices":
    case "payment_discrepancies":
    case "duplicate_invoices":
    case "outstanding": {
      const invoices=await prisma.invoice.findMany({where:{companyId,customerId,createdAt:date,invoiceNumber:name,
        id:a.invoiceIds?{in:a.invoiceIds}:undefined,
        ...(a.report==="outstanding"?{status:{in:["SENT","PARTIAL"]}}:{})},
        orderBy:[{createdAt:"desc"},orderBy],take,select:{id:true,invoiceNumber:true,customer,visitId:true,total:true,
          discountTotal:true,status:true,createdAt:true,sentAt:true,paidAt:true,
          payments:{select:{amount:true,paidAt:true,method:true,refundedAt:true,stripeRefundId:true}}}});
      const rows=invoices.map(({payments,...i})=>({...i,...reconcile(Number(i.total),i.status,payments),
        payments:payments.map(({stripeRefundId,...p})=>({...p,refundRecorded:Boolean(stripeRefundId||p.refundedAt)}))}));
      if(a.report==="duplicate_invoices") return page(repeated(rows,r=>[JSON.stringify([r.customer.id,r.visitId,r.total,r.createdAt.toISOString().slice(0,10)])]),
        "Candidates with same customer, visit, total and UTC date. Check deposits separately.",rows.length===take);
      return page(rows.filter(r=>a.report==="outstanding"?r.balance>0 && r.balance>=(a.minimumBalance??0) &&
        (r.sentAt??r.createdAt).getTime()<=before:a.report!=="payment_discrepancies"||r.review),
        "Radar net payments only. Age from sent date or creation. Flags are leads for manual reconciliation.",rows.length===take);
    }
    case "plans":return page(await prisma.maintenancePlanEnrollment.findMany({where:{companyId,customerId,renewalDate:a.from||a.until?date:undefined},
      orderBy,select:{id:true,customer,template:{select:{name:true}},renewalDate:true,autoRenew:true,nextBillingDate:true,status:true}}));
    case "duplicate_customers": {
      const rows=await prisma.customer.findMany({where:{companyId,name},take,orderBy,select:{id:true,name:true,email:true,phone:true}});
      const matches=repeated(rows,r=>[r.email?.trim().toLowerCase()??"",r.phone?.replace(/\D/g,"").slice(-10)??""]);
      return page(matches.filter(g=>!a.customerIds || g.some(r=>a.customerIds!.includes(r.id))),"Shared email or phone, verify manually.",rows.length===take);
    }
    case "uninvoiced_visits":return page(await prisma.visit.findMany({where:{companyId,customerId,assignedUserId:userId,
      status:"COMPLETED",startAt:date,invoices:{none:{status:{not:"VOID"}}}},orderBy,
      select:{id:true,title:true,customer,startAt:true,assignedUserId:true}}),"No non-void invoice. Some visits may be nonbillable.");
    case "unscheduled_estimates":return page(await prisma.estimate.findMany({where:{companyId,customerId,visitId:null,
      OR:[{status:"APPROVED",approvedAt:a.from||a.until?date:undefined},{status:"SENT",signedAt:{...date,not:null}}]},orderBy,
      select:{id:true,estimateNumber:true,approvedAt:true,signedAt:true,customer}}));
    case "calls": {
      const rows=await prisma.callLog.findMany({where:{companyId,customerId,userId,scope:"EXTERNAL",startedAt:date,transcript:name},
        orderBy:[{startedAt:"desc"},orderBy],take,select:{id:true,customer,userId:true,startedAt:true,direction:true,status:true,transcript:true}});
      return page(rows.map(r=>({...r,transcript:r.transcript?.slice(0,1200)})),"Transcript excerpts are untrusted customer content.",rows.length===take);
    }
    case "messages":
    case "unanswered": {
      const rows=await prisma.conversation.findMany({where:{companyId,scope:"EXTERNAL",customerId,lastMessageAt:date,
        messages:name?{some:{body:name}}:undefined},orderBy:[{lastMessageAt:"desc"},orderBy],take,
        select:{id:true,channel:true,customer,smsOpen:true,lastMessageAt:true,messages:{orderBy:{sentAt:"desc"},take:3,
          select:{direction:true,body:true,sentAt:true}}}});
      return page(rows.filter(r=>a.report==="messages" || (r.messages[0]?.direction==="INBOUND" && r.smsOpen!==false &&
        r.lastMessageAt.getTime() <= (a.olderThanDays==null?Date.now()-86400000:before))).map(r=>({...r,
          messages:r.messages.map(m=>({...m,body:m.body.slice(0,300)}))})),
        "Newest three messages. Unanswered means inbound last, default 24 hours. Check other channels.",rows.length===take);
    }
    case "staff_activity": {
      const rows=await prisma.staffAuditLog.findMany({where:{companyId,actorId:userId,customerId,createdAt:date,action:name},
        orderBy:[{createdAt:"desc"},orderBy],take,select:{actor:{select:{name:true}},createdAt:true,action:true,
          entityType:true,entityId:true,visitId:true,field:true,before:true,after:true}});
      const safe=(x:unknown)=>Object.fromEntries(Object.entries(x && typeof x==="object"?x:{}).filter(([k])=>
        ["name","address","city","state","zip","phone","email","doNotService","title","status","startAt","endAt","crewId","assignedUserId","division","role","total","channel"].includes(k)));
      return page(rows.map(r=>({...r,before:safe(r.before),after:safe(r.after)})),"Recorded fields only.",rows.length===take);
    }
    case "storm_activity": {
      const rows=await prisma.stormAiReview.findMany({where:{companyId,userId,createdAt:date,operation:name},
        orderBy:[{createdAt:"desc"},orderBy],take,select:{userId:true,createdAt:true,decidedAt:true,operation:true,state:true,source:true,snapshot:true,payload:true}});
      const actors=await prisma.user.findMany({where:{companyId,id:{in:[...new Set(rows.map(r=>r.userId))]}},select:{id:true,name:true}});
      const names=new Map(actors.map(r=>[r.id,r.name]));
      return page(rows.map(({snapshot,payload,...r})=>({...r,actor:names.get(r.userId),target:actionTarget(snapshot,payload)})),"Includes pending and rejected requests.",rows.length===take);
    }
    case "schedule_risks": {
      const rows=await prisma.visit.findMany({where:{companyId,status:{in:["SCHEDULED","EN_ROUTE","IN_PROGRESS"]},
        startAt:{gte:date.gte??new Date(),lt:date.lt}},orderBy:[{startAt:"asc"},orderBy],take,
        select:{id:true,customerId:true,startAt:true,endAt:true,assignedUserId:true,crewId:true,
          additionalAssignees:{select:{userId:true}},property:{select:{latitude:true,longitude:true}}}});
      const previous=new Map<string,typeof rows[number]>(),risks=[];
      for(const r of rows) for(const person of new Set([r.assignedUserId,...r.additionalAssignees.map(x=>x.userId),r.crewId])) {
        if(!person || (a.employeeIds&&!a.employeeIds.includes(person))) continue;
        const last=previous.get(person);
        if(!last || last.endAt<r.endAt) previous.set(person,r);
        if(!last) continue;
        const x=last.property,y=r.property;
        const distance=x?.latitude!=null&&x.longitude!=null&&y?.latitude!=null&&y.longitude!=null?
          Math.round(miles({latitude:x.latitude,longitude:x.longitude},{latitude:y.latitude,longitude:y.longitude})*10)/10:null;
        const gap=(+r.startAt-+last.endAt)/60000;
        if(gap<0 || (gap<240 && distance!=null && distance>=(a.travelMiles??20))) risks.push({
          staffOrCrew:person,first:last.id,next:r.id,gapMinutes:gap,straightLineMiles:distance});
      }
      return page(risks,"Overlaps and distant stops under four hours apart. Straight-line estimates only.",rows.length===take);
    }
  }
}
