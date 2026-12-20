import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { normalizePhone } from "@/lib/inbox/phone";
import { getStaffOnlineBookingSlots, listBookableStaff, loadOnlineBookingCompany } from "./staff-availability";
import { resolveServiceAreaByZip } from "@/lib/service-areas";
import { onVisitTimeChanged } from "@/lib/notifications/visit-events";
import { recordTouchEvent, parseAttributionFromMetadata } from "@/lib/attribution";

export const STORM = "seed-company";
export const SMS = "I agree to receive appointment confirmations, reminders and scheduling updates by text from Storm Sprinklers at this number. Frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help.";
export class BookingProblem extends Error {
  constructor(message:string,readonly status=400){super(message)}
}
export const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
const territory = {
  "utah-county":"cmqoqzbt1004wecxixefn3wpm", "salt-lake-county":"cmqoqzbt1004wecxixefn3wpm",
  "davis-county":"cmqoqzbq6004secxidwvi8941", "weber-county":"cmqoqzbq6004secxidwvi8941"
};
const titles={repair:"Sprinkler repair",seasonal:"Sprinkler maintenance",installation:"Sprinkler installation estimate"};
export const service=z.enum(["repair","seasonal","installation"]);
const field=z.string().trim().min(1).max(150);
export const booking=z.object({
  category:service,zip:z.string().regex(/^\d{5}$/),startAt:z.string().datetime(),endAt:z.string().datetime(),
  employeeId:field,name:field,phone:z.string().max(25).regex(/^[+() .0-9-]+$/).transform(v=>v.replace(/\D/g,"").replace(/^1(?=\d{10}$)/,""))
    .refine(v=>/^[2-9]\d\d[2-9]\d{6}$/.test(v)&&!/^([0-9])\1{9}$/.test(v)).transform(normalizePhone),
  email:z.string().trim().email().max(254).toLowerCase(),address:field,city:field,
  notes:z.string().max(5000),requestKey:z.string().min(16).max(100),sessionId:z.string().max(200).optional(),
  agent:z.enum(["muse","dot","other"]).optional(),tracking:z.record(z.string(),z.unknown()).optional()
});
export type Booking=z.infer<typeof booking>;
export type Approval={method:"website"|"approval-page"|"verified-chat"|"inbound-sms";evidence:string;at:string};
export const fingerprint=(b:Booking)=>hash(JSON.stringify([b.phone,b.name,b.email,b.address,b.city,b.zip,b.startAt,b.endAt,b.category,b.employeeId,b.agent]));
export async function stormOffer(companyId:string,zip:string){
  if(companyId!==STORM || !/^\d{5}$/.test(zip))throw new BookingProblem("Unsupported service area",403);
  const [company,area,staff]=await Promise.all([loadOnlineBookingCompany(companyId),resolveServiceAreaByZip(companyId,zip),listBookableStaff(companyId)]);
  if(!company || company.name!=="Storm Sprinklers" || company.onlineBookingVirtualOnly || company.timezone!=="America/Denver")
    throw new BookingProblem("Online scheduling unavailable. Call Storm.",503);
  const worker=area && staff.find(s=>s.id===territory[area.slug as keyof typeof territory]);
  if(!area||!worker)throw new BookingProblem("Online scheduling unavailable for this ZIP.",409);
  const slots=await getStaffOnlineBookingSlots({companyId,businessHours:company.businessHours,
    bookingLeadTimeHours:company.bookingLeadTimeHours,timeZone:company.timezone,slotMinutes:180,staff:[worker],days:28});
  const extra=await prisma.visit.findMany({where:{companyId,status:{not:"CANCELLED"},endAt:{gt:new Date()},
    additionalAssignees:{some:{userId:worker.id}}},select:{startAt:true,endAt:true}});
  return {areaId:area.id,employeeId:worker.id,employeeName:worker.name,
    slots:slots.filter(s=>!extra.some(v=>v.startAt<new Date(s.endAt)&&v.endAt>new Date(s.startAt)))
      .map(({startAt,endAt})=>({startAt,endAt}))};
}

export async function bookStorm(companyId:string,b:Booking,approval:Approval){
  if(companyId!==STORM)throw new BookingProblem("Invalid account",403);
  const fp=fingerprint(b);
  const startAt=new Date(b.startAt),endAt=new Date(b.endAt);
  const result=await prisma.$transaction(async tx=>{
    // Serialize Storm web writes only. Concurrent requests re-read the committed receipt.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(8017090681)`;
    const [receipt]=await tx.$queryRaw<{visit_id:string|null;request_hash:string;valid:boolean}[]>`
      SELECT visit_id,request_hash,expires_at>now() AS valid FROM storm_web_booking
      WHERE company_id=${companyId} AND request_key=${b.requestKey} FOR UPDATE`;
    if(receipt && receipt.request_hash!==fp)throw new BookingProblem("Details changed. Choose a new time.",409);
    if(receipt?.visit_id)return {visitId:receipt.visit_id,created:false};
    if(approval.method==="inbound-sms"&&!receipt?.valid)throw new BookingProblem("Expired request",410);
    const offer=await stormOffer(companyId,b.zip);
    if(offer.employeeId!==b.employeeId || !offer.slots.some(s=>s.startAt===b.startAt&&s.endAt===b.endAt))
      throw new BookingProblem("Please choose an available time.",409);
    const digits=b.phone.slice(-10);
    const people=await tx.customer.findMany({where:{companyId,OR:[{phone:{in:[b.phone,digits,"1"+digits]}},
      {email:{equals:b.email,mode:"insensitive"}}]},take:3,
      select:{id:true,phone:true,doNotService:true,appointmentReminderSmsOptOut:true}});
    let person=people[0];
    if(people.length>1 || (person && (!person.phone || normalizePhone(person.phone)!==b.phone || person.doNotService || person.appointmentReminderSmsOptOut)))
      throw new BookingProblem("Please call Storm to verify your appointment preferences.",409);
    const phone={in:[b.phone,digits,"1"+digits]};
    if(await tx.blockedContact.findFirst({where:{companyId,OR:[{phone},{email:b.email},...(person?[{customerId:person.id}]:[])]}}) ||
       await tx.marketingSmsSuppression.findFirst({where:{companyId,phone}}))
      throw new BookingProblem("Text messaging unavailable for this number. Please call Storm.",403);
    const address={address:b.address,city:b.city,state:"UT",zip:b.zip};
    const conflict=await tx.visit.findFirst({where:{companyId,status:{not:"CANCELLED"},startAt:{lt:endAt},endAt:{gt:startAt},
      OR:[{assignedUserId:b.employeeId},{additionalAssignees:{some:{userId:b.employeeId}}},{address:{equals:b.address,mode:"insensitive"},zip:b.zip},
        ...(person?[{customerId:person.id}]:[])]}});
    if(conflict || await tx.appointmentHold.findFirst({where:{companyId,expiresAt:{gt:new Date()},startAt:{lt:endAt},endAt:{gt:startAt}}})
       || await tx.timeOffRequest.findFirst({where:{companyId,userId:b.employeeId,status:"APPROVED",startAt:{lt:endAt},endAt:{gt:startAt}}}))
      throw new BookingProblem("Conflicting appointment. Choose another time.",409);
    if(b.agent && await tx.visit.findFirst({where:{companyId,status:{not:"CANCELLED"},endAt:{gt:new Date()},
      createdAt:{gt:new Date(Date.now()-86400000)},tags:{has:"online-booking"},
      OR:[{address:{equals:b.address,mode:"insensitive"},zip:b.zip},...(person?[{customerId:person.id}]:[])]}}))
      throw new BookingProblem("A recent booking already exists. Call Storm to make changes.",409);
    if(!person) person=await tx.customer.create({data:{companyId,name:b.name,phone:b.phone,email:b.email,...address,
      leadSource:"Online booking",marketingSmsOptOut:true,marketingEmailOptOut:true,appointmentReminderSmsOptOut:false}});
    const customerId=person.id;
    const property=await tx.customerProperty.findFirst({where:{companyId,customerId,zip:b.zip,address:{equals:b.address,mode:"insensitive"}}})
      ?? await tx.customerProperty.create({data:{companyId,customerId,name:"Service address",...address,isPrimary:false}});
    const visit=await tx.visit.create({data:{companyId,customerId,propertyId:property.id,title:titles[b.category],startAt,endAt,
      division:b.category==="installation"?"INSTALL":"SERVICE",serviceAreaId:offer.areaId,assignedUserId:b.employeeId,
      status:"SCHEDULED",...address,tags:["online-booking",b.category,...(b.agent?["agent-booking",b.agent]:[])]}});
    if(b.category==="repair")await tx.visitLineItem.create({data:{visitId:visit.id,name:"Service Fee",unitPrice:39.99,total:39.99,quantity:1}});
    if(b.notes){
      const admin=await tx.user.findFirstOrThrow({where:{companyId,role:"ADMIN",status:"ACTIVE"},select:{id:true}});
      await tx.visitNote.create({data:{visitId:visit.id,authorId:admin.id,body:"Website booking · "+b.name+"\n"+b.notes}});
    }
    await tx.$executeRaw`INSERT INTO storm_web_booking(company_id,request_key,visit_id,phone,source,evidence,consent_text,approved_at,request_hash)
      VALUES(${companyId},${b.requestKey},${visit.id},${b.phone},${approval.method},${approval.evidence},${SMS},${new Date(approval.at)},${fp})
      ON CONFLICT(company_id,request_key) DO UPDATE SET visit_id=excluded.visit_id,source=excluded.source,evidence=excluded.evidence,
      consent_text=excluded.consent_text,approved_at=excluded.approved_at,pending=NULL,code_hash=NULL,expires_at=NULL`;
    await tx.marketingEvent.create({data:{companyId,occurredAt:new Date(),eventType:"BOOKING_COMPLETED",source:"WEBSITE",externalId:"booking-completed:"+visit.id,
      sessionId:b.agent?b.requestKey:b.sessionId,pagePath:b.agent?"/agent-booking/confirm":"/schedule/confirm",
      metadata:JSON.parse(JSON.stringify({attribution:b.tracking,visitId:visit.id,employeeId:b.employeeId,
        ...(b.agent?{agentIntent:b.requestKey,agentSource:b.agent,agentService:b.category}:{})}))}});
    return {visitId:visit.id,created:true,customerId};
  },{timeout:20000,maxWait:5000});
  if(result.created){
    await recordTouchEvent({companyId,customerId:result.customerId!,eventType:"FORM_SUBMIT",method:"FORM",
      attribution:{...parseAttributionFromMetadata({attribution:b.tracking}),formSource:"online-booking",leadSource:"online-booking"},
      pagePath:"/schedule/confirm",phone:b.phone}).catch(()=>console.warn("Radar booking attribution unavailable"));
    await onVisitTimeChanged({companyId,visitId:result.visitId,isInitialSchedule:true}).catch(()=>console.warn("Radar schedule notification unavailable"));
  }
  return {visitId:result.visitId};
}
