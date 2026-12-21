import {NextRequest,NextResponse} from "next/server";
import {requireSessionUser,forbiddenResponse} from "@/lib/api-auth";
import {hiringScope} from "@/lib/hiring/access";
import {preferences} from "@/lib/hiring/calendar";
import {seal} from "@/lib/hiring/private";
import {getGeneralGoogleOAuthConfig} from "@/lib/google-oauth/config";
import {exchangeGoogleCalendarOAuthCode,isGoogleCalendarConfigured} from "@/lib/google-calendar/client";
import {createOAuthState,verifyOAuthState} from "@/lib/google-oauth/oauth";
import {prisma} from "@/lib/prisma";
import {createHash} from "node:crypto";

export async function GET(req:NextRequest){
  const u=await requireSessionUser();
  if(u.trueRole||!await hiringScope(u))return forbiddenResponse();
  const origin=process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
  const callback=new URL("/api/hiring/calendar",origin).href;
  const provider="interview-"+createHash("sha256").update(u.id).digest("hex");
  const params=req.nextUrl.searchParams;
  const redirect=(status:string)=>NextResponse.redirect(new URL("/hiring/calendar?google="+status,origin));
  if(params.has("state")||params.has("code")||params.has("error")){
    if(await verifyOAuthState(params.get("state")||"",provider)!==u.companyId || !params.get("code"))return redirect("failed");
    try {
      const result=await exchangeGoogleCalendarOAuthCode(params.get("code")!,callback);
      if(!result.refresh_token)return redirect("failed");
      const token=seal(result.refresh_token,"calendar:"+u.id);
      await prisma.$executeRaw`INSERT INTO hiring_calendar_preferences(user_id,encrypted_token) VALUES (${u.id},${token}) ON CONFLICT(user_id) DO UPDATE SET encrypted_token=excluded.encrypted_token`;
      return redirect("connected");
    }catch{return redirect("failed")}
  }
  if(params.has("connect")){
    if(!isGoogleCalendarConfigured())return redirect("failed");
    const q=new URLSearchParams({client_id:getGeneralGoogleOAuthConfig().clientId,redirect_uri:callback,response_type:"code",access_type:"offline",prompt:"consent",
      scope:"https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.events.owned",
      state:await createOAuthState(u.companyId,provider)});
    return NextResponse.redirect("https://accounts.google.com/o/oauth2/v2/auth?"+q);
  }
  const p=await preferences(u.id);
  return Response.json({configured:isGoogleCalendarConfigured(),connected:!!p?.encrypted_token,sms:p?.sms_enabled??false,callback});
}
export async function DELETE(){
  const u=await requireSessionUser();
  if(u.trueRole||!await hiringScope(u))return forbiddenResponse();
  await prisma.$executeRaw`UPDATE hiring_calendar_preferences SET encrypted_token=null WHERE user_id=${u.id}`;
  return Response.json({ok:true});
}
