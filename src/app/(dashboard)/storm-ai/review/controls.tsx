"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";

async function submit(body:object) {
  const response = await fetch("/api/storm-ai/review",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Request failed");
  return data;
}
export function Decision({id}:{id:string}) {
  const [status,setStatus] = useState("");
  async function decide(action:"confirm"|"reject") {
    setStatus("Submitting...");
    try {
      const result = await submit({action,id});
      if (result.dial) {
        setStatus("Dialer requested. Complete the call on your device.");
        window.location.assign("tel:"+result.dial);
      } else setStatus(action==="reject"?"Rejected.":"Radar accepted the request. "+(result.warning || result.id || ""));
    } catch(e) {setStatus((e instanceof Error?e.message:"Request failed") + " Check Radar before retrying.");}
  }
  return status?<p role="status">{status}</p>:<div className="flex gap-3">
    <Button variant="outline" onClick={()=>decide("reject")}>Reject</Button>
    <Button onClick={()=>decide("confirm")}>Confirm action</Button>
  </div>;
}
export function Memory({initial}:{initial:string}) {
  const [text,setText] = useState(initial);
  const [status,setStatus] = useState("");
  return <section className="border-t pt-5 space-y-3">
    <h2 className="font-semibold text-lg">Personal memory</h2>
    <p>Storm AI includes these preferences in new chat and voice requests for your current role. Leave out secrets and customer records. Clear the field and save to forget.</p>
    <textarea aria-label="Personal memory" className="w-full border rounded-lg p-3 bg-background" rows={5} maxLength={2000}
      value={text} onChange={e=>{setText(e.target.value);setStatus("");}}/>
    <Button onClick={async()=>{try {await submit({action:"memory",text});setStatus("Saved");} catch {setStatus("Could not save");}}}>Save memory</Button>
    <span className="ml-3" role="status">{status} {text.length}/2000</span>
  </section>;
}
