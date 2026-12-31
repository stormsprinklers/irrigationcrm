"use client";
import {useEffect,useState} from "react";
import {Button} from "@/components/ui/button";
import {siteKeys,siteLabels,siteRulesSchema,type SiteRules} from "@/lib/installation/sitePricing";
import {toast} from "sonner";

const endpoint="/api/settings/installation";
export function InstallationSettings(){
  const [info,setInfo]=useState<{siteRules:SiteRules;revision:string;expires?:string;current?:boolean;approved?:boolean}>();
  const [busy,setBusy]=useState(false);
  async function load(){
    const result=await fetch(endpoint,{cache:"no-store"});
    if(result.ok)setInfo(await result.json());
  }
  useEffect(()=>{void load().catch(()=>undefined);},[]);
  if(!info)return null;
  return <section className="space-y-4 rounded-lg border bg-white p-6 text-sm">
    <h2 className="text-base font-semibold">Full Installation · Sprinkler Designer</h2>
    <LandscapeSettings rules={info.siteRules} reload={load}/>
    <form className="space-y-4 border-t pt-4" onSubmit={async e=>{
    e.preventDefault();
    const form=e.currentTarget;
    setBusy(true);
    try{
      const res=await fetch(endpoint,{method:"POST",body:new FormData(form)});
      if(!res.ok)throw Error();
      form.reset();await load();toast.success("Installation documents saved.");
    }catch{toast.error("Check the expiration date and PDF, then try again.");}
    finally{setBusy(false);}
  }}>
    <h3 className="font-semibold">Customer documents</h3>
    <p>{info.current&&info.approved?"Documents approved. Certificate expires "+info.expires+".":"Full Installation needs a current certificate and an approved guide."}</p>
    <label className="block">General-use certificate of insurance · PDF up to 3.8 MB
      <input className="mt-2 block" required name="coi" type="file" accept="application/pdf"/></label>
    <label className="block">Expires <input type="date" className="ml-2 rounded border p-2" required name="expires"/></label>
    <label className="block"><input type="checkbox" required name="approved" value={info.revision}/> I approve this certificate and the{" "}
      <a className="underline" target="_blank" rel="noreferrer" href={endpoint+"?guide"}>15-question guide</a> for residential estimates.</label>
    <Button disabled={busy} type="submit">{busy?"Saving…":"Save installation documents"}</Button>
  </form></section>;
}

const columns=[
  ["price","Price / sq ft"],["minimum","Minimum ($)"],
  ["materials","Materials"],["labor","Labor"],["equipment","Equipment, fuel & disposal"],
] as const;

function LandscapeSettings({rules,reload}:{rules:SiteRules;reload:()=>Promise<void>}){
  const [busy,setBusy]=useState(false);
  return <details open>
    <summary className="cursor-pointer font-semibold">Landscape rates and minimums</summary>
    <p className="my-3 text-muted-foreground">Each minimum applies once per service. Changes apply to new Designer sessions.</p>
    <form className="space-y-3" onSubmit={async e=>{
      e.preventDefault();
      const fields=new FormData(e.currentTarget);
      const parsed=siteRulesSchema.safeParse(Object.fromEntries(siteKeys.map(id=>[id,
        Object.fromEntries(columns.map(([key])=>{
          const raw=fields.get(id+"-"+key);
          return [key,raw?Number(raw):NaN];
        }))])));
      if(!parsed.success){toast.error("Check the rates and minimums.");return;}
      setBusy(true);
      try{
        const result=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(parsed.data)});
        if(!result.ok)throw Error();
        await reload();
        toast.success("Landscape prices and costs saved.");
      }catch{toast.error("Could not save landscape rates. Review the values and try again.");}
      finally{setBusy(false);}
    }}>
      <fieldset disabled={busy} className="grid gap-3 xl:grid-cols-3">
        {siteKeys.map(id=><div key={id} className="min-w-0 space-y-2 rounded-lg border p-3">
          <h4 className="font-semibold">{siteLabels[id]}{id!=="sod"?" · 2–3 in":""}</h4>
          {columns.map(([key,label])=><div key={key}>
            {key==="materials"&&<p className="mb-2 border-t pt-3 text-xs font-medium text-muted-foreground">Internal cost per sq ft</p>}
            <label className="flex items-center justify-between gap-2">
              <span>{label}</span>
              <input required aria-label={siteLabels[id]+" "+label} name={id+"-"+key}
                className="w-24 rounded border p-2 text-right tabular-nums" type="number" inputMode="decimal"
                min={key==="price"?0.00001:0} max={9999999} step={key==="minimum"?0.01:0.00001}
                defaultValue={rules[id][key]}/>
            </label>
          </div>)}
        </div>)}
      </fieldset>
      <Button type="submit" disabled={busy}>{busy?"Saving…":"Save landscape rates"}</Button>
    </form>
  </details>;
}
