import { prisma } from "@/lib/prisma";

type Event = {externalId:string|null; eventType:string; metadata:unknown; sessionId:string|null};
type Visit = {hcpId:string;localId:string};
type PaidInvoice = {id:string;visitId:string|null;total:unknown};
type Lookup = (companyId:string, jobs:string[]) => Promise<{visits:Visit[];invoices:PaidInvoice[]}>;

const lookup:Lookup = async(companyId,jobs)=>{
  const direct=await prisma.visit.findMany({where:{companyId,id:{in:jobs}},select:{id:true}});
  const legacy=await prisma.hcpEntityMapping.findMany({
    where:{companyId,entityType:"VISIT",hcpId:{in:jobs}},select:{localId:true,hcpId:true}
  });
  const visits=[...direct.map(v=>({localId:v.id,hcpId:v.id})),...legacy];
  const invoices=visits.length ? await prisma.invoice.findMany({
    where:{companyId,visitId:{in:visits.map(v=>v.localId)},status:"PAID"},
    select:{id:true,visitId:true,total:true}
  }) : [];
  return {visits,invoices};
};

export async function agentBookingReport(companyId:string,events:Event[],load:Lookup=lookup) {
  const groups=new Map<string,{prepared:Set<string>;confirmed:Set<string>;jobs:Set<string>}>();
  const seenJobs=new Set<string>();
  const completed=new Set<string>();
  for(const e of events){
    if(!e.metadata || typeof e.metadata!=="object" || !e.sessionId) continue;
    const {agentSource:source,agentIntent:ref,visitId,jobId:legacyJob}=e.metadata as Record<string,unknown>;
    const jobId=visitId??legacyJob;
    if(typeof source!=="string" || !["muse","dot","other"].includes(source) || ref!==e.sessionId) continue;
    const row=groups.get(source) ?? {prepared:new Set<string>(),confirmed:new Set<string>(),jobs:new Set<string>()};
    if(e.eventType==="AGENT_PREPARED" && e.externalId==="agent-prepared:"+ref) row.prepared.add(ref);
    else if(e.eventType==="BOOKING_COMPLETED" && typeof jobId==="string" && jobId &&
      e.externalId==="booking-completed:"+jobId && !seenJobs.has(jobId) && !completed.has(ref)){
      row.confirmed.add(ref);
      row.jobs.add(jobId);
      seenJobs.add(jobId);
      completed.add(ref);
    }else continue;
    groups.set(source,row);
  }
  const {visits,invoices}=seenJobs.size ? await load(companyId,[...seenJobs]) : {visits:[],invoices:[]};
  const paid=new Map<string,number>();
  const counted=new Set<string>();
  for(const invoice of invoices){
    if(!invoice.visitId || counted.has(invoice.id)) continue;
    counted.add(invoice.id);
    paid.set(invoice.visitId,(paid.get(invoice.visitId)??0)+Math.round(Number(invoice.total)*100));
  }
  return Array.from(groups,([source,row])=>{
    const matched=new Set(visits.filter(v=>row.jobs.has(v.hcpId)).map(v=>v.localId));
    const converted=[...row.confirmed].filter(ref=>row.prepared.has(ref)).length;
    return {source,prepared:row.prepared.size,bookings:row.jobs.size,
      conversion:row.prepared.size?100*converted/row.prepared.size:null,matched:matched.size,
      paidCents:[...matched].reduce((n,id)=>n+(paid.get(id)??0),0)};
  });
}
