import { NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { pilotTag } from "@/lib/ai-receptionist/pilot";
import { pilotConfig } from "@/lib/ai-receptionist/pilot-service";
import { getSidebandPublicWssUrl, isAiReceptionistConfigured } from "@/lib/ai-receptionist/auth";
import { getTwilioClient } from "@/lib/inbox/twilio";
import { appBaseUrl } from "@/lib/voice/identity";

async function bridgeHealthy(){
  if(!isAiReceptionistConfigured())return false;
  const url=new URL(getSidebandPublicWssUrl());
  if(url.protocol!=="wss:"||url.pathname!=="/twilio/media")return false;
  const r=await fetch("https://"+url.host+"/",{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(4000)});
  const v=await r.json();
  return r.ok && v.ok===true && v.mode==="receptionist" && v.separateMediaBudget===true && v.verifiedPriceResponses===true && v.waitForCaller===true && v.pilotNoiseReduction===true && v.pilotSpokenPrices===true;
}

export async function GET(){
  try{
    const user=await requireSessionUser();
    if(!["ADMIN","MANAGER"].includes(user.role))return NextResponse.json({error:"Forbidden"},{status:403});
    const node=await prisma.callFlowNode.findFirst({where:{flow:{companyId:user.companyId,phoneNumbers:{none:{}}},
      type:"AI_RECEPTIONIST",config:{path:["mode"],equals:pilotTag}}});
    const parsed=pilotConfig.safeParse(node?.config);
    if(!parsed.success)return NextResponse.json({pilot:null});
    const {number,tester}=parsed.data;
    const line=await prisma.phoneNumber.findFirst({where:{companyId:user.companyId,e164:number,numberType:"TRACKING",
      callFlowId:null,assignedUserId:null,trackingSource:null,isPrimary:false},select:{twilioSid:true}});
    const [bridge,twilio]=await Promise.all([
      bridgeHealthy().catch(()=>false),
      (async()=>{
        if(!line?.twilioSid)return false;
        const n=await getTwilioClient().incomingPhoneNumbers(line.twilioSid).fetch();
        return n.phoneNumber===number && n.voiceMethod==="POST" && !n.voiceApplicationSid &&
          n.voiceUrl===appBaseUrl()+"/api/twilio/voice/inbound";
      })().catch(()=>false)
    ]);
    return NextResponse.json({pilot:{number,tester:tester.slice(-4),bridge,twilio}},{headers:{"Cache-Control":"private, no-store"}});
  }catch{return unauthorizedResponse();}
}
