import {NextRequest} from "next/server";
import {authorizeCronRequest} from "@/lib/security/trusted-request";
import {prisma} from "@/lib/prisma";
import {sendSms} from "@/lib/inbox/twilio";
import {normalizePhone} from "@/lib/inbox/phone";
import {getCompanyCallerId} from "@/lib/voice/company-phone";
import {preferences} from "@/lib/hiring/calendar";

export async function GET(request:NextRequest){
  const denied=authorizeCronRequest(request);
  if(denied)return denied;
  await prisma.$executeRaw`DELETE FROM hiring_documents WHERE expires_at<=now()`;
  const now=Date.now();
  const bookings=await prisma.hiringScreenBooking.findMany({
    where:{status:"SCHEDULED",startAt:{gt:new Date(now),lte:new Date(now+600000)},applicant:{stage:{not:"REJECTED"}},manager:{status:"ACTIVE"}},
    include:{applicant:{select:{phone:true}},manager:{select:{phone:true}},company:{select:{timezone:true}}}
  });
  let sent=0,failed=0;
  for(const b of bookings){
    const [r]=await prisma.$queryRaw<{applicant_consent:boolean;applicant_claimed:Date|null;manager_claimed:Date|null}[]>`SELECT * FROM hiring_reminders WHERE booking_id=${b.id}`;
    if(!r)continue;
    const from=await getCompanyCallerId(b.companyId);
    if(!from)continue;
    const time=b.startAt.toLocaleTimeString("en-US",{timeZone:b.company.timezone||"America/Denver",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
    for(const manager of [false,true]){
      if(manager ? r.manager_claimed||!(await preferences(b.managerUserId))?.sms_enabled : r.applicant_claimed||!r.applicant_consent)continue;
      const to=normalizePhone((manager?b.manager.phone:b.applicant.phone)||"");
      if(!/^\+1\d{10}$/.test(to))continue;
      const contact={companyId:b.companyId,phone:{in:[to,to.slice(2)]}};
      if(await prisma.blockedContact.findFirst({where:contact,select:{id:true}}) ||
         await prisma.customer.findFirst({where:{...contact,appointmentReminderSmsOptOut:true},select:{id:true}}))continue;
      // Claim separately before handing off to Twilio, including overlapping cron runs.
      const claimed=manager
        ? await prisma.$executeRaw`UPDATE hiring_reminders SET manager_claimed=now() WHERE booking_id=${b.id} AND manager_claimed IS NULL`
        : await prisma.$executeRaw`UPDATE hiring_reminders SET applicant_claimed=now() WHERE booking_id=${b.id} AND applicant_claimed IS NULL AND applicant_consent`;
      if(!claimed)continue;
      try{
        await sendSms({companyId:b.companyId,from,to,body:"Phone interview at "+time+". "+(manager?"Open Radar Hiring for the applicant’s number.":"We’ll call you at this number.")+" Reply STOP to opt out."});
        sent++;
      }catch{failed++;console.error("Interview SMS failed",b.id,manager?"manager":"applicant")}
    }
  }
  return Response.json({sent,failed});
}
