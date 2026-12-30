import {installationUser} from "@/lib/installation/session";
import {canViewProfitMargins} from "@/lib/employees";
import {requireFieldVisitAccess} from "@/lib/field/visit-guard";
import {prisma} from "@/lib/prisma";
import {loadVisitJobCosts} from "@/lib/visits/job-costs";
import {readWork,lockJob,record} from "@/lib/installation/work";
import {progress,costSummary,command,apply,lead} from "@/lib/installation/progress";

type Params={params:Promise<{id:string}>};
const reply=(data:object,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
async function authorize(req:Request,id:string){
  const user=await installationUser(req).catch(()=>null);
  if(!user || user.trueRole || !["ADMIN","MANAGER","TECH","INSTALLER"].includes(user.role)||
    !(await requireFieldVisitAccess(user,id)).ok)return;
  return user;
}
export async function GET(req:Request,{params}:Params){
  const {id}=await params;
  const user=await authorize(req,id);
  if(!user)return reply({},403);
  const work=await readWork(prisma,user.companyId,id);
  if(!work)return reply({job:null});
  const job={...progress(work,Date.now()),canControl:canViewProfitMargins(user.role)||lead(work)===user.id};
  if(!canViewProfitMargins(user.role))return reply({job});
  const visit=await prisma.visit.findFirstOrThrow({where:{id,companyId:user.companyId},
    select:{costReports:{take:1,orderBy:{submittedAt:"desc"},select:{actual:true}}}});
  const parts=visit.costReports[0]?.actual as {quantity:number;unitCost:number|null}[]|undefined;
  const report=costSummary(work,job,parts??null);
  const costs=parts?await loadVisitJobCosts(user.companyId,id):null;
  const payrollCents=costs?.labor.length && costs.labor.every(row=>row.cost!=null)
    ?Math.round(costs.laborCost*100):null;
  return reply({job,report:{...report,payrollCents}});
}

export async function POST(req:Request,{params}:Params){
  const {id}=await params;
  const user=await authorize(req,id);
  if(!user)return reply({},403);
  const parsed=command.safeParse(await req.json().catch(()=>null));
  if(!parsed.success)return reply({error:"Check the task and crew size."},400);
  const manager=canViewProfitMargins(user.role);
  if(!manager && parsed.data.action==="correct")return reply({},403);
  const result=await prisma.$transaction(async db=>{
    const locked=await lockJob(db,user.companyId,id);
    if(!locked?.work)return reply({},404);
    if(locked.status!=="IN_PROGRESS" && parsed.data.action!=="correct")
      return reply({error:"Start or resume the visit first."},409);
    const work=locked.work,now=Date.now();
    let event;
    try{event=apply(work,parsed.data,user.id,now,manager);}
    catch(error){return reply({error:(error as Error).message},409);}
    await record(db,user.companyId,id,work,event);
    return reply({ok:true});
  });
  return result;
}
