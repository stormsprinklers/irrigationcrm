import { NextRequest, NextResponse } from "next/server";
import { authenticateIntegration,isIntegrationContext } from "@/lib/integrations/auth";
import { STORM, SMS, booking, BookingProblem, bookStorm, stormOffer } from "@/lib/booking/storm";
import { askForText } from "@/lib/booking/storm-text";
import { prisma } from "@/lib/prisma";
import { z } from "zod";

const response=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
function problem(e:unknown){
  if(e instanceof BookingProblem)return response({error:e.message},e.status);
  if(e instanceof z.ZodError)return response({error:"Check the appointment, address and contact details."},400);
  console.error("Storm booking unavailable",e instanceof Error?e.name:"error");
  return response({error:"Unable to verify appointment. Please call Storm before retrying."},503);
}
export async function GET(req:NextRequest){
  const auth=await authenticateIntegration(req,"WEBSITE","booking-availability");
  if(!isIntegrationContext(auth))return auth;
  if(auth.companyId!==STORM)return response({error:"Unavailable"},403);
  try{
    const key=req.nextUrl.searchParams.get("receipt");
    if(key){
      const [row]=await prisma.$queryRaw<{visit_id:string|null}[]>`SELECT visit_id FROM storm_web_booking WHERE company_id=${STORM} AND request_key=${key}`;
      return response({confirmed:!!row?.visit_id});
    }
    return response(await stormOffer(auth.companyId,req.nextUrl.searchParams.get("zip")??""));
  }catch(e){return problem(e)}
}
export async function POST(req:NextRequest){
  const auth=await authenticateIntegration(req,"WEBSITE","booking-submit");
  if(!isIntegrationContext(auth))return auth;
  if(auth.companyId!==STORM)return response({error:"Unavailable"},403);
  try{
    const data=await req.json();
    const b=booking.parse(data);
    if(data.method==="request-text")return response(await askForText(auth.companyId,b));
    const proof=z.object({method:z.enum(["website","approval-page","verified-chat"]),sms:z.literal(true),approved:z.literal(true),
      disclosure:z.literal(SMS),at:z.string().datetime(),evidence:z.string().min(8).max(150)}).parse(data);
    const elapsed=Date.now()-Date.parse(proof.at);
    if(elapsed < -30000 || elapsed>5*60000 || !!b.agent!==(proof.method!=="website"))throw new BookingProblem("Please confirm your appointment and reminders again.");
    return response(await bookStorm(auth.companyId,b,proof));
  }catch(e){return problem(e)}
}
