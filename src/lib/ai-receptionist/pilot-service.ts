import { randomUUID } from "node:crypto";
import type { ReceptionistCall, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getStaffOnlineBookingSlots } from "@/lib/booking/staff-availability";
import { clampOnlineBookingSlotMinutes } from "@/lib/booking/availability";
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

type Search=z.infer<typeof rehearsalTools.find_windows> & {areaId:string};
async function cityArea(companyId:string,city:string){
  const codes=cityZips(city);
  if(!codes.length)return null;
  const matches=await prisma.serviceAreaZip.findMany({where:{zipCode:{in:codes},serviceArea:{companyId}},
    select:{serviceAreaId:true},distinct:["serviceAreaId"]});
  return matches.length===1?matches[0].serviceAreaId:null;
}
const ordinals="first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth twenty-first twenty-second twenty-third twenty-fourth twenty-fifth twenty-sixth twenty-seventh twenty-eighth twenty-ninth thirtieth thirty-first".split(" ");
export function spokenSlot(start:Date,end:Date,timeZone:string){
  const weekday=start.toLocaleDateString("en-US",{timeZone,weekday:"long"});
  const date=Number(start.toLocaleDateString("en-US",{timeZone,day:"numeric"}));
  const time=new Intl.DateTimeFormat("en-US",{timeZone,hour:"numeric",minute:"2-digit"});
  return `${weekday} the ${ordinals[date-1]} · ${time.format(start)} – ${time.format(end)}`;
}
export function windowWording(options:{label:string}[]){
  if(!options.length)return "What other day works for you?";
  let lastDay="";
  const labels=options.map(({label})=>{
    const [day,time]=label.split(" · ");
    if(!time)return label;
    const prefix=day===lastDay?"":day+" ";
    lastDay=day;
    return prefix+time.replaceAll(":00","").replace(" – "," to ");
  });
  if(labels.length===1)return labels[0]+". Does that work for you?";
  return new Intl.ListFormat("en-US",{type:"disjunction"}).format(labels)+". What time works best for you?";
}
type WindowOption={windowId:string;label:string;startAt:string;endAt:string};
export async function windows(companyId:string, query:Search) {
  const area=query.areaId && await prisma.serviceArea.findFirst({where:{id:query.areaId,companyId},select:{id:true}});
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
  const offeredDays=new Set<string>();
  for(const slot of slots){
    const start=new Date(slot.startAt),end=new Date(slot.endAt);
    const h=hours?.[weekday.format(start).toLowerCase()];
    // Treat major holiday exceptions as staff-review dates in the pilot.
    if (["12-25","01-01"].includes(day.format(start).slice(-5))) continue;
    if(!h?.open || clock.format(start)<h.start || clock.format(end)>h.end ||
       +start< +now+company.bookingLeadTimeHours*3600000 ||
       !canOfferDay(offeredDays,day.format(start),query.preferredDate) ||
       (query.preference && query.preference!==(clock.format(start)<"12:00"?"morning":"afternoon"))) continue;
    // Conservative travel buffers; account for secondary assignments too.
    const free=slot.availableUserIds.some(id=>!visits.some(v=>{
      if(v.assignedUserId!==id&&!v.additionalAssignees.some(a=>a.userId===id))return false;
      const buffer=(v.serviceAreaId===area.id?15:45)*60000;
      return +v.startAt < +end+buffer && +v.endAt > +start-buffer;
    }));
    if(!free)continue;
    offeredDays.add(day.format(start));
    options.push({windowId:slot.startAt,startAt:slot.startAt,endAt:slot.endAt,label:spokenSlot(start,end,timeZone)});
    if(options.length===2)break;
  }
  return options;
}
export function canOfferDay(days:Set<string>,date:string,preferredDate?:string){
  return preferredDate ? preferredDate===date : !days.has(date);
}
type Proposal={action:"book"|"move"|"cancel";proposalId:string;expires:number;issue:string;window?:WindowOption;turns:number};
export type State={pilot:true;city?:string;areaId?:string;contact?:{firstName:string;lastName:string;streetAddress:string;city:string};verified?:boolean;attempts?:number;query?:Search;options?:WindowOption[];pending?:Proposal;visit?:string;cancelled?:boolean;review?:string};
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
      const areaId=city?await cityArea(companyId,city):zip?(await resolveServiceAreaByZip(companyId,zip))?.id:null;
      if(!areaId)return {covered:null,staffReviewRequired:true};
      if(state.city!==city||state.areaId!==areaId){
        delete state.pending; delete state.options; delete state.query; delete state.contact;
      }
      state.areaId=areaId;
      if(city)state.city=city;else delete state.city;
      return {covered:true,city};
    }
    case "verify_test_visit":{
      const {reference}=rehearsalTools[tool].parse(raw);
      state.attempts=(state.attempts??0)+1;
      if(state.attempts>3||reference.replace(/\s/g,"")!=="4721")return {error:"Unable to verify. Request staff help."};
      state.verified=true;
      return {fictionalVisit:state.cancelled?"Cancelled":state.visit??"Demo sprinkler repair next month, morning"};
    }
    case "find_windows":{
      const input=rehearsalTools[tool].parse(raw);
      const city=input.city??state.city;
      delete state.pending;
      delete state.options;
      delete state.query;
      if(!city)return {wording:"What city is the property in?"};
      const areaId=await cityArea(companyId,city);
      if(!areaId)return {staffReviewRequired:true,wording:"Could I have the full service address for staff review?"};
      if(state.city!==city)delete state.contact;
      state.city=city;
      state.areaId=areaId;
      state.query={...input,city,areaId};
      state.options=await windows(companyId,state.query);
      return {windows:state.options,wording:windowWording(state.options)};
    }
    case "prepare_visit":{
      const a=rehearsalTools[tool].parse(raw);
      if(a.action!=="book"&&(!state.verified||state.cancelled))return {error:"Verify an active demo visit first."};
      const window=state.options?.find(w=>w.windowId===a.windowId);
      if(a.action!=="cancel"&&!window)return {error:"Select an offered window first."};
      if(a.action==="book"){
        if(!a.streetAddress||!state.city)return {error:"Ask for the full street address."};
        if(!a.firstName||!a.lastName)return {error:"Ask only for missing first or last name."};
        state.contact={firstName:a.firstName,lastName:a.lastName,streetAddress:a.streetAddress,city:state.city};
      }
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
