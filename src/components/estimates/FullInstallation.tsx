"use client";
import {useEffect,useRef,useState} from "react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";

export function FullInstallation({estimateId,optionId,refresh}:{estimateId:string;optionId:string;refresh:()=>Promise<void>}){
  const [loading,setLoading]=useState(false);
  const launched=useRef(false);
  useEffect(()=>{
    const reload=()=>{if(launched.current) void refresh().catch(()=>toast.error("Refresh Radar to see your installation."));};
    window.addEventListener("focus",reload);
    return ()=>window.removeEventListener("focus",reload);
  },[refresh]);
  async function open(){
    setLoading(true);
    try {
      const result=await fetch("/api/estimates/installation",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({estimateId,optionId}),cache:"no-store"});
      const data=await result.json();
      if(!result.ok){toast.error(data.error||"Cannot open this draft.");return;}
      const form=document.createElement("form");
      form.method="POST";form.action=data.url;form.target="_blank";form.rel="noopener";
      const input=document.createElement("input");
      input.type="hidden";input.name="ticket";input.value=data.ticket;
      form.append(input);document.body.append(form);
      launched.current=true;
      try{form.submit();}finally{form.remove();}
    }catch{toast.error("Could not launch Full Installation.");}
    finally{setLoading(false);}
  }
  return <Button type="button" size="sm" disabled={loading} onClick={open}>{loading?"Opening…":"Full Installation"}</Button>;
}
