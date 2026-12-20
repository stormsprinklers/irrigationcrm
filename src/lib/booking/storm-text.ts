import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { normalizePhone } from "@/lib/inbox/phone";
import { bookStorm,booking,BookingProblem,STORM,hash,fingerprint,type Booking } from "./storm";

export async function askForText(companyId:string,b:Booking){
  if(companyId!==STORM || !b.agent)throw new BookingProblem("Unavailable",403);
  const company=await prisma.company.findUniqueOrThrow({where:{id:companyId},select:{twilioPhone:true,name:true}});
  if(!company.twilioPhone || company.name!=="Storm Sprinklers")throw new BookingProblem("Text line unavailable",503);
  const line=normalizePhone(company.twilioPhone);
  const code=randomBytes(5).toString("hex").toUpperCase();
  await prisma.$executeRaw`DELETE FROM storm_web_booking WHERE expires_at<now() AND visit_id IS NULL`;
  const changed=await prisma.$executeRaw`INSERT INTO storm_web_booking(company_id,request_key,phone,source,request_hash,code_hash,pending,expires_at)
      VALUES(${companyId},${b.requestKey},${b.phone},'pending',${fingerprint(b)},${hash(code)},${JSON.stringify({...b,line})}::jsonb,now()+interval '10 minutes')
      ON CONFLICT(company_id,request_key) DO NOTHING`;
  if(!changed)throw new BookingProblem("Already prepared. Check the original request.",409);
  return {to:line,message:"BOOK "+code,expiresInMinutes:10};
}

export async function receiveBookingText(companyId:string,from:string,to:string,body:string,sid:string){
  const code=/^BOOK ([A-F0-9]{10})$/i.exec(body.trim())?.[1].toUpperCase();
  if(!code || companyId!==STORM || !sid)return null;
  const [row]=await prisma.$queryRaw<{pending:Booking & {line:string}}[]>`
    SELECT pending FROM storm_web_booking WHERE company_id=${companyId} AND code_hash=${hash(code)}
    AND phone=${normalizePhone(from)} AND expires_at>now() AND visit_id IS NULL`;
  if(!row || row.pending.line!==normalizePhone(to))return "That code is unavailable. Please check the number and code or contact Storm.";
  const b=booking.parse(row.pending);
  try {
    await bookStorm(companyId,b,{method:"inbound-sms",evidence:sid,at:new Date().toISOString()});
    return ""; // Radar's standard visit confirmation is the only confirmation.
  }catch(e){
    if(e instanceof BookingProblem)return "Could not schedule this time. Please contact Storm Sprinklers.";
    throw e;
  }
}
