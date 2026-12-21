import { prisma } from "@/lib/prisma";
import { getSessionUser, type SessionUser } from "@/lib/api-auth";
import { getEmployeeWorkSchedule, saveEmployeeWorkSchedule } from "@/lib/schedule/time-off";
import { employeeSelectFields, ROLE_DESCRIPTIONS } from "@/lib/employees";
import { pushEmployeeToLms } from "@/lib/integrations/lms-sync";
import { sendStaffSetupEmail } from "@/lib/staff-auth";
import { getAppBaseUrl } from "@/lib/app-url";
import type { Division, UserRole } from "@prisma/client";
import { parseOperation, type Operation } from "./operations";

type Fields = Record<string, string | number | boolean>;
function week(p:Fields) {
  return Array.from({length:7},(_,dayOfWeek)=>{
    const isWorking=String(p.weekdays).includes(String(dayOfWeek));
    return {dayOfWeek,isWorking,startTime:isWorking?String(p.startTime):null,endTime:isWorking?String(p.endTime):null};
  });
}
export async function staffSnapshot(user:SessionUser, operation:string, p:Fields) {
  const id=String(p.employeeId), companyId=user.companyId;
  if(user.role!=="ADMIN" || user.trueRole || id===user.id) throw Error("Forbidden");
  const employee=await prisma.user.findFirstOrThrow({
    where:{companyId,id,status:"ACTIVE",systemKind:null,role:{notIn:["ADMIN","AFFILIATE"]},
      ...(operation==="resend_setup"?{passwordHash:null}:{})},
    select:{name:true,firstName:true,lastName:true,email:true,title:true,division:true,role:true,updatedAt:true}
  });
  const result:Record<string,unknown>={employee};
  if(operation==="change_staff_role") result.access=ROLE_DESCRIPTIONS[p.role as UserRole];
  if(operation==="set_availability") {
    result.currentWeek=await getEmployeeWorkSchedule(companyId,id);
    result.newWeek=week(p);
  }
  if(operation==="decide_time_off") result.request=await prisma.timeOffRequest.findFirstOrThrow({
    where:{companyId,userId:id,id:String(p.requestId),status:"PENDING",type:"TIME_OFF"},
    select:{startAt:true,endAt:true,status:true,type:true,updatedAt:true}
  });
  if(operation==="crew_membership" || operation==="area_membership") {
    const crew=operation==="crew_membership";
    const target=crew?await prisma.crew.findFirstOrThrow({where:{companyId,id:String(p.crewId)},select:{name:true,foremanUserId:true,updatedAt:true}}):
      await prisma.serviceArea.findFirstOrThrow({where:{companyId,id:String(p.serviceAreaId)},select:{name:true,updatedAt:true}});
    if("foremanUserId" in target && target.foremanUserId===id && p.membership==="remove") throw Error("Replace crew lead first");
    const member=crew?await prisma.crewMember.findFirst({where:{crewId:String(p.crewId),userId:id}}):
      await prisma.userServiceArea.findFirst({where:{serviceAreaId:String(p.serviceAreaId),userId:id}});
    if(Boolean(member)!==(p.membership==="remove")) throw Error("Membership changed");
    result.target=target;
    result.currentMembership=member?.id ?? null;
  }
  return result;
}

export async function applyStaffChange(op:Operation,data:Fields,reviewId:string) {
  const user=await getSessionUser();
  if(!user || user.role!=="ADMIN" || user.trueRole) throw Error("Forbidden");
  const p=parseOperation(user.role,op,data);
  const companyId=user.companyId, userId=String(p.employeeId);
  const review=await prisma.stormAiReview.findFirstOrThrow({
    where:{id:reviewId,companyId,userId:user.id,role:"ADMIN",operation:op,state:"processing"},
    select:{snapshot:true}
  });
  const {isDeepStrictEqual}=await import("node:util");
  const current=await staffSnapshot(user,op,p);
  if(!isDeepStrictEqual(JSON.parse(JSON.stringify(current)),review.snapshot)) throw Error("Changed");
  const employee=current.employee as {firstName:string;lastName:string;updatedAt:Date};
  switch(op) {
    case "edit_employee":
    case "change_staff_role":
    case "archive_employee": {
      const firstName=String(p.firstName??employee.firstName), lastName=String(p.lastName??employee.lastName);
      const updated=await prisma.user.update({where:{id:userId,companyId,updatedAt:employee.updatedAt},
        data:op==="archive_employee"?{status:"ARCHIVED"}:op==="change_staff_role"?{role:p.role as UserRole}:{
          firstName,lastName,name:[firstName,lastName].filter(Boolean).join(" "),
          title:p.title as string|undefined,division:p.division as Division|undefined,
        },select:employeeSelectFields()});
      const sync=await pushEmployeeToLms(updated);
      return Response.json({ok:true,warning:sync.ok?undefined:"Saved in Radar. Check Learning sync."});
    }
    case "resend_setup": {
      const sent=await sendStaffSetupEmail(userId,getAppBaseUrl());
      return Response.json({ok:sent.ok});
    }
    case "set_availability":
      await saveEmployeeWorkSchedule(companyId,userId,week(p));
      break;
    case "decide_time_off":
      await prisma.timeOffRequest.update({where:{id:String(p.requestId),companyId,userId,status:"PENDING",type:"TIME_OFF",
        updatedAt:(current.request as {updatedAt:Date}).updatedAt},data:{status:p.status as "APPROVED"|"DENIED",
        reviewNotes:p.reviewNotes as string|undefined,reviewedAt:new Date(),reviewedById:user.id}});
      break;
    case "crew_membership": {
      const crewId=String(p.crewId);
      if(p.membership==="add") await prisma.crewMember.create({data:{userId,crewId}});
      else await prisma.crewMember.delete({where:{id:String(current.currentMembership),crewId,userId}});
      break;
    }
    case "area_membership": {
      const serviceAreaId=String(p.serviceAreaId);
      if(p.membership==="add") await prisma.userServiceArea.create({data:{userId,serviceAreaId}});
      else await prisma.userServiceArea.delete({where:{id:String(current.currentMembership),serviceAreaId,userId}});
      break;
    }
    default: throw Error("Forbidden");
  }
  return Response.json({ok:true});
}
