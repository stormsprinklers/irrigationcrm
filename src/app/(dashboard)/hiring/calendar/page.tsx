"use client";
import {useEffect,useState} from "react";
import {ContentArea} from "@/components/layout/ContentArea";
import {Button} from "@/components/ui/button";
import {DEFAULT_BUSINESS_HOURS} from "@/lib/company/types";
import {toast} from "sonner";

export default function InterviewCalendar(){
  const [hours,setHours]=useState(DEFAULT_BUSINESS_HOURS);
  const [lead,setLead]=useState(2);
  const [sms,setSms]=useState(false);
  const [saving,setSaving]=useState(false);
  const [settings,setSettings]=useState<{connected:boolean;configured:boolean;callback:string;timezone:string;managerName:string;calendarError:boolean}|null>(null);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    Promise.all(["availability","calendar"].map(async path=>{
      const r=await fetch("/api/hiring/"+path);if(!r.ok)throw Error();return r.json();
    })).then(([a,c])=>{
      setHours(a.weeklyHours);setLead(a.leadTimeHours);setSms(c.sms);setSettings({...a,...c});
    }).catch(()=>setFailed(true));
    if(new URLSearchParams(location.search).get("google")==="failed")toast.error("Calendar connection failed. Please reconnect.");
  },[]);
  if(!settings)return <ContentArea>{failed?"Could not load your calendar. Please refresh.":"Loading…"}</ContentArea>;
  return <ContentArea className="max-w-3xl">
    <h1 className="text-2xl font-semibold">My interview calendar</h1>
    <p className="my-3">{settings.managerName} · 10-minute phone screens · {settings.timezone}</p>
    <div className="mb-5 space-y-2 rounded-xl bg-white p-5 shadow-sm">
      <h2 className="font-semibold">Personal Google Calendar</h2>
      <p>Block busy times on your primary calendar and add new interviews as private events. Save schedule changes before connecting.</p>
      {settings.calendarError&&<p role="alert">Calendar unavailable. Reconnect before accepting new bookings.</p>}
      {settings.configured?<a className="inline-block underline" href="/api/hiring/calendar?connect=1">{settings.connected?"Reconnect Google Calendar":"Connect Google Calendar"}</a>:<p>Google setup required. Callback URL <code className="break-all">{settings.callback}</code></p>}
      {settings.connected&&<Button className="ml-3" variant="outline" onClick={async()=>{if((await fetch("/api/hiring/calendar",{method:"DELETE"})).ok)location.reload()}}>Disconnect</Button>}
    </div>
    <form className="space-y-4 rounded-xl bg-white p-5 shadow-sm" onSubmit={async e=>{
      e.preventDefault();setSaving(true);
      try{
        const r=await fetch("/api/hiring/availability",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({weeklyHours:hours,leadTimeHours:lead,sms})});
        if(!r.ok)throw Error();toast.success("Interview hours saved");
      }catch{toast.error("Could not save. Check the hours and try again.")}finally{setSaving(false)}
    }}>
      <h2 className="font-semibold">Weekly interview hours</h2>
      {Object.keys(DEFAULT_BUSINESS_HOURS).map(day=>{
        const h=hours[day];
        const update=(patch:Partial<typeof h>)=>setHours({...hours,[day]:{...h,...patch}});
        return <div key={day} className="flex flex-wrap items-center gap-2">
          <label className="w-36 capitalize"><input type="checkbox" checked={h.open} onChange={e=>update({open:e.target.checked})}/> {day}</label>
          {h.open?["start","end"].map(k=><input type="time" className="rounded-md border p-2" key={k} required aria-label={day+" "+k} value={k==="start"?h.start:h.end} onChange={e=>update({[k]:e.target.value})}/>):"Unavailable"}
        </div>
      })}
      <label className="block">Minimum notice in hours <input className="w-20 rounded border p-2" type="number" min={0} max={72} required value={lead} onChange={e=>setLead(Number(e.target.value))}/></label>
      <label className="block"><input type="checkbox" checked={sms} onChange={e=>setSms(e.target.checked)}/> Text my employee phone 10 minutes before each interview. Message and data rates may apply. Reply STOP to opt out.</label>
      <Button disabled={saving}>Save interview hours</Button>
    </form>
  </ContentArea>
}
