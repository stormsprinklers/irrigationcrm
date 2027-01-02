"use client";
import {useState,useEffect} from "react";
import {CalendarSync} from "lucide-react";
import {toast} from "sonner";
import {annualPrice,computePeriodAmount} from "@/lib/maintenance-plans/billing";
import {formatCurrency,BILLING_FREQUENCY_LABELS} from "@/lib/maintenance-plans/format";
import type {MaintenancePlanTemplateDTO} from "@/lib/maintenance-plans/types";

export function PlanPicker({id,open,close}:{id:string;open:boolean;close:()=>void}){
  const [plans,setPlans]=useState<MaintenancePlanTemplateDTO[]>([]);
  const [offer,setOffer]=useState<{name:string;amount:number;frequency:string;zones:number}|null>(null);
  const [zones,setZones]=useState(8);
  const [busy,setBusy]=useState(false);
  const url="/api/estimates/"+id+"/plan";
  const [loadedId, setLoadedId] = useState("");
  const [attempt,retry]=useState(0);
  const [state,setState]=useState<"loading"|"ready"|"failed">("loading");
  useEffect(()=>{
    if (busy) return;
    const controller = new AbortController();
    setState("loading");
    fetch(url,{signal:controller.signal}).then(async r=>{
      if(!r.ok) throw Error();
      const data=await r.json();
      if(!Array.isArray(data.plans)) throw Error();
      if(controller.signal.aborted) return;
      setLoadedId(id); setPlans(data.plans); setOffer(data.offer); setState("ready");
    }).catch(()=>{if(!controller.signal.aborted)setState("failed")});
    return ()=>controller.abort();
  },[url,open,busy,attempt]);
  async function save(body:unknown){
    setBusy(true);
    try{
      const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      if(!r.ok)throw Error((await r.json()).error);
      close();
    }catch(e){toast.error(e instanceof Error?e.message:"Unable to save plan")}
    finally{setBusy(false)}
  }
  if (state === "failed") return (
    <div role="alert" className="space-y-1 text-sm">
      {loadedId === id && offer && <p>Last saved offer: {offer.name}</p>}
      <p>Could not load plans. <button type="button" className="underline" onClick={() => retry(n => n + 1)}>Retry</button></p>
    </div>
  );
  if(state==="loading" || loadedId !== id)return <p role="status">Loading plans...</p>;
  if(!plans.length&&!offer)return open?<p>No plans available. <button type="button" onClick={close}>Close</button></p>:null;
  return <>
    {offer&&<div className="rounded-lg border bg-sky-50 p-3 text-sm">
      <CalendarSync className="inline size-5"/> {offer.name} · {offer.zones} zones · {formatCurrency(offer.amount)} {offer.frequency.toLowerCase().replaceAll("_"," ")}
      <p>Billed separately across all estimate options.</p>
      <button disabled={busy} onClick={()=>save({remove:true})}>Remove plan</button>
    </div>}
    {open&&<div className="space-y-2 border-b p-2 text-sm">
      <label>Property zones <input className="w-20 rounded border p-1" type="number" min="1" value={zones} onChange={e=>setZones(Number(e.target.value))}/></label>
      {plans.map(p=>{
        const annual=annualPrice(p,zones);
        return <div key={p.id} className="rounded-lg bg-sky-50 p-3">
          <CalendarSync className="mr-2 inline size-5 text-sky-700"/><strong>{p.name}</strong> · {formatCurrency(computePeriodAmount(annual,"MONTHLY"))}/mo equivalent
          <div className="flex flex-wrap gap-2 pt-2">{[...p.allowedBillingFrequencies].sort((a,b)=>Number(b==="MONTHLY")-Number(a==="MONTHLY")).map(f=>
            <button key={f} type="button" disabled={busy} className="rounded border bg-white p-2" onClick={()=>save({id:p.id,zones,frequency:f})}>{offer?"Replace":"Add"} · {formatCurrency(computePeriodAmount(annual,f,p.durationYears))} {BILLING_FREQUENCY_LABELS[f]}</button>)}</div>
        </div>
      })}
    </div>}
  </>;
}
