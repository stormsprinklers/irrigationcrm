"use client";
import {useEffect,useState} from "react";
import {Button} from "@/components/ui/button";
import {toast} from "sonner";

const endpoint="/api/settings/installation";
export function InstallationSettings(){
  const [info,setInfo]=useState<{revision:string;expires?:string;current?:boolean;approved?:boolean}>();
  const [busy,setBusy]=useState(false);
  async function load(){
    const result=await fetch(endpoint,{cache:"no-store"});
    if(result.ok)setInfo(await result.json());
  }
  useEffect(()=>{void load().catch(()=>undefined);},[]);
  if(!info)return null;
  return <form className="space-y-4 rounded-lg border bg-white p-6 text-sm" onSubmit={async e=>{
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
    <h2 className="text-base font-semibold">Full Installation · Sprinkler Designer</h2>
    <p>{info.current&&info.approved?"Documents approved. Certificate expires "+info.expires+".":"Full Installation needs a current certificate and an approved guide."}</p>
    <label className="block">General-use certificate of insurance · PDF up to 3.8 MB
      <input className="mt-2 block" required name="coi" type="file" accept="application/pdf"/></label>
    <label className="block">Expires <input type="date" className="ml-2 rounded border p-2" required name="expires"/></label>
    <label className="block"><input type="checkbox" required name="approved" value={info.revision}/> I approve this certificate and the{" "}
      <a className="underline" target="_blank" rel="noreferrer" href={endpoint+"?guide"}>15-question guide</a> for residential estimates.</label>
    <Button disabled={busy} type="submit">{busy?"Saving…":"Save installation documents"}</Button>
  </form>;
}
