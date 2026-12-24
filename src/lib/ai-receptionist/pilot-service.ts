import { randomUUID } from "node:crypto";
import type { ReceptionistCall, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getStaffOnlineBookingSlots } from "@/lib/booking/staff-availability";
import { formatSlotLabel, clampOnlineBookingSlotMinutes } from "@/lib/booking/availability";
import { resolveServiceAreaByZip } from "@/lib/service-areas";
import { hashToolArgs } from "./auth";
import { cityZips, pilotTag, rehearsalTools, estimate, type RehearsalTool } from "./pilot";
import { z } from "zod";

export const pilotConfig = z.object({
  mode:z.literal(pilotTag), number:z.string().regex(/^\+1\d{10}$/), tester:z.string().regex(/^\+1\d{10}$/),
  enabled:z.literal(true)
});
export function pilotMatches(raw:unknown,to:string|undefined|null,from:string){
  const cfg=pilotConfig.safeParse(raw);
  return cfg.success && cfg.data.number===to && cfg.data.tester===from;
}

type Search=z.infer<typeof rehearsalTools.find_windows>;
type WindowOption={windowId:string;label:string;startAt:string;endAt:string};
export async function windows(companyId:string, query:Search) {
  const area=await resolveServiceAreaByZip(companyId,query.zip);
  if(!area) return [];
  const company=await prisma.company.findUniqueOrThrow({where:{id:companyId},select:{
    timezone:true,businessHours:true,bookingLeadTimeHours:true,onlineBookingSlotMinutes:true
  }});
  const staff=await prisma.user.findMany({where:{companyId,status:"ACTIVE",systemKind:null,
    onlineBookingEnabled:true,appleDemoAccount:false,
    division:query.service==="installation_estimate"?"INSTALL":"SERVICE",
    serviceAreas:{some:{serviceAreaId:area.id}}
  },select:{id:true,name:true,email:true}});
  if(!staff.length)return [];
  const timeZone=company.timezone||"America/Denver";
  const now=new Date();
  const slots=await getStaffOnlineBookingSlots({...company,companyId,staff,timeZone,from:now,days:21,
    slotMinutes:clampOnlineBookingSlotMinutes(company.onlineBookingSlotMinutes)});
  const ids=staff.map(s=>s.id);
  const visits=await prisma.visit.findMany({where:{companyId,status:{not:"CANCELLED"},
    startAt:{lt:new Date(+now+23*86400000)},endAt:{gt:now},
    OR:[{assignedUserId:{in:ids}},{additionalAssignees:{some:{userId:{in:ids}}}}]},
    select:{startAt:true,endAt:true,assignedUserId:true,additionalAssignees:{select:{userId:true}},serviceAreaId:true}});
  const day=new Intl.DateTimeFormat("sv-SE",{timeZone});
  const clock=new Intl.DateTimeFormat("en-GB",{timeZone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  const weekday=new Intl.DateTimeFormat("en-US",{timeZone,weekday:"long"});
  const hours=company.businessHours as Record<string,{open:boolean;start:string;end:string}>|null;
  const options:WindowOption[]=[];
  for(const slot of slots){
    const start=new Date(slot.startAt),end=new Date(slot.endAt);
    const h=hours?.[weekday.format(start).toLowerCase()];
    // Treat major holiday exceptions as staff-review dates in the pilot.
    if (["12-25","01-01"].includes(day.format(start).slice(-5))) continue;
    if(!h?.open || clock.format(start)<h.start || clock.format(end)>h.end ||
       +start< +now+company.bookingLeadTimeHours*3600000 ||
       (query.preferredDate && query.preferredDate!==day.format(start)) ||
       (query.preference && query.preference!==(clock.format(start)<"12:00"?"morning":"afternoon"))) continue;
    // Conservative travel buffers; account for secondary assignments too.
    const free=slot.availableUserIds.some(id=>!visits.some(v=>{
      if(v.assignedUserId!==id&&!v.additionalAssignees.some(a=>a.userId===id))return false;
      const buffer=(v.serviceAreaId===area.id?15:45)*60000;
      return +v.startAt < +end+buffer && +v.endAt > +start-buffer;
    }));
    if(free)options.push({windowId:slot.startAt,startAt:slot.startAt,endAt:slot.endAt,label:formatSlotLabel(slot.startAt,slot.endAt,timeZone)});
    if(options.length===3)break;
  }
  return options;
}
type Proposal={action:"book"|"move"|"cancel";proposalId:string;expires:number;issue:string;window?:WindowOption;turns:number};
export type State={pilot:true;verified?:boolean;attempts?:number;query?:Search;options?:WindowOption[];pending?:Proposal;visit?:string;cancelled?:boolean;review?:string};
export async function simulate(state:State,tool:RehearsalTool,raw:unknown,companyId:string,turns:number,reply=""){
  switch(tool){
    case "website_estimate":{
      const {service,zones}=rehearsalTools[tool].parse(raw);
      const result=estimate(service,zones);
      if("assessmentRequired" in result)state.review="Pricing unavailable: "+service;
      return result;
    }
    case "check_area":{
      const {city,zip}=rehearsalTools[tool].parse(raw);
      if(zip)return {covered:!!await resolveServiceAreaByZip(companyId,zip)};
      const codes=city?cityZips(city):[];
      const match=codes.length && await prisma.serviceAreaZip.findFirst({
        where:{zipCode:{in:codes},serviceArea:{companyId}},select:{zipCode:true}
      });
      return match ? {covered:true,city,bookingRequiresZip:true}
        : {covered:null,askForZip:true};
    }
    case "verify_test_visit":{
      const {reference}=rehearsalTools[tool].parse(raw);
      state.attempts=(state.attempts??0)+1;
      if(state.attempts>3||reference.replace(/\s/g,"")!=="4721")return {error:"Unable to verify. Request staff help."};
      state.verified=true;
      return {fictionalVisit:state.cancelled?"Cancelled":state.visit??"Demo sprinkler repair next month, morning"};
    }
    case "find_windows":{
      state.query=rehearsalTools[tool].parse(raw);
      delete state.pending;
      state.options=await windows(companyId,state.query);
      return state.options.length?{windows:state.options}:{staffReviewRequired:true};
    }
    case "prepare_visit":{
      const a=rehearsalTools[tool].parse(raw);
      if(a.action!=="book"&&(!state.verified||state.cancelled))return {error:"Verify an active demo visit first."};
      const window=state.options?.find(w=>w.windowId===a.windowId);
      if(a.action!=="cancel"&&!window)return {error:"Select an offered window first."};
      const proposalId=randomUUID();
      state.pending={proposalId,action:a.action,issue:a.issue,expires:Date.now()+480000,turns,...(a.action==="cancel"?{}:{window})};
      return {proposalId,action:a.action,window:state.pending.window?.label,issue:a.issue,askForConfirmation:true};
    }
    case "confirm_visit":{
      const a=rehearsalTools[tool].parse(raw),p=state.pending;
      if(!p||p.proposalId!==a.proposalId||p.expires<=Date.now())return {error:"Prepare a fresh proposal."};
      if(turns<=p.turns || !/^(yes|yeah|yep|correct|confirm|confirmed|go ahead|please do|that works|sounds good|absolutely|sí)( please| go ahead| do it)?[.! ,]*$/i.test(reply.trim()))return {error:"Wait for a new caller response before confirming."};
      if(p.window&&(!state.query||!(await windows(companyId,state.query)).some(w=>w.windowId===p.window?.windowId))){
        delete state.pending;
        return {error:"Window no longer available. Search again."};
      }
      state.cancelled=p.action==="cancel";
      if(p.window) state.visit=p.window.label;
      delete state.pending;
      delete state.options;
      return {simulationOnly:true,action:p.action,window:p.window?.label,reference:"4721"};
    }
    case "request_help":{
      const a=rehearsalTools[tool].parse(raw);
      state.review=a.kind+": "+a.reason;
      delete state.pending;
      return {simulationOnly:true,reviewRecorded:true};
    }
  }
}

export async function runPilot(call:ReceptionistCall,name:string,args:unknown){
  if(!Object.hasOwn(rehearsalTools,name))return {ok:false,error:"Unavailable in rehearsal"};
  const tool=name as RehearsalTool;
  const state=structuredClone(call.conversationJson) as State;
  if(state?.pilot!==true)return {ok:false,error:"Invalid rehearsal"};
  const start=Date.now();
  let data;
  try{
    data=await simulate(state,tool,args,call.companyId,call.transcript.match(/^Caller:/gm)?.length??0,call.transcript.split(/^Caller:/m).pop()?.split("\n")[0]);
  }catch(e){
    data={error:tool==="website_estimate"?"Price unavailable. Do not give any numbers. Offer staff review.":
      e instanceof z.ZodError?"Check required details with the caller.":"Unavailable. Request staff review."};
  }
  const error="error" in data?data.error:null;
  await prisma.$transaction(async tx=>{
    const updated=await tx.receptionistCall.updateMany({where:{id:call.id,companyId:call.companyId,status:"ACTIVE",
      conversationJson:{equals:call.conversationJson as Prisma.InputJsonValue}},
      data:{conversationJson:state as Prisma.InputJsonValue}});
    if(!updated.count)throw new Error("Rehearsal changed. Retry.");
    await tx.receptionistToolInvocation.create({data:{companyId:call.companyId,receptionistCallId:call.id,
      tool:"test_"+tool,argsHash:hashToolArgs(args),resultCode:error?"REVIEW":"OK",errorMessage:error,latencyMs:Date.now()-start}});
  });
  return {ok:!error,data,simulationOnly:true};
}
