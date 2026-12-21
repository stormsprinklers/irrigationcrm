import {prisma} from "@/lib/prisma";
import {getGeneralGoogleOAuthConfig} from "@/lib/google-oauth/config";
import {unseal} from "./private";

export async function preferences(id:string) {
  const [row]=await prisma.$queryRaw<{encrypted_token:string|null;sms_enabled:boolean}[]>`SELECT encrypted_token,sms_enabled FROM hiring_calendar_preferences WHERE user_id=${id}`;
  return row;
}

async function googleRequest(userId:string,path:string,data:unknown){
  const token=(await preferences(userId))?.encrypted_token;
  if(!token)return null;
  const {clientId,clientSecret}=getGeneralGoogleOAuthConfig();
  const auth=await fetch("https://oauth2.googleapis.com/token",{
    method:"POST",signal:AbortSignal.timeout(6000),
    body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,refresh_token:unseal(token,"calendar:"+userId),grant_type:"refresh_token"})
  });
  if(!auth.ok)throw new Error("Reconnect your Google calendar");
  const {access_token}=await auth.json();
  const response=await fetch("https://www.googleapis.com/calendar/v3/"+path,{
    method:"POST",signal:AbortSignal.timeout(6000),
    headers:{Authorization:"Bearer "+access_token,"Content-Type":"application/json"},body:JSON.stringify(data)
  });
  if(!response.ok)throw new Error("Unable to reach Google Calendar");
  return response.json();
}
export async function calendarBusy(id:string,start:Date,end:Date){
  const result=await googleRequest(id,"freeBusy",{timeMin:start.toISOString(),timeMax:end.toISOString(),items:[{id:"primary"}]});
  if(result===null)return [];
  const calendar=result.calendars?.primary;
  if(!Array.isArray(calendar?.busy)||calendar.errors?.length)throw new Error("Unable to check busy times");
  return calendar.busy.map((v:{start:string;end:string})=>({start:new Date(v.start),end:new Date(v.end)})) as {start:Date;end:Date}[];
}
export async function addInterview(id:string,start:Date,end:Date){
  await googleRequest(id,"calendars/primary/events",{summary:"Phone interview · Radar",visibility:"private",start:{dateTime:start.toISOString()},end:{dateTime:end.toISOString()},reminders:{useDefault:false}});
}
