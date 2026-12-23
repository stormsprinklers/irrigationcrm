"use client";
import {useEffect,useState} from "react";

type Part={id:string;name:string;quantity:number};
type Review={parts:Part[];version:string};
export function MaterialReview({id,busy,cancel,submit}:{id:string;busy:boolean;cancel:()=>void;submit:(data:unknown)=>void}){
  const [review,setReview]=useState<Review>();
  const [rows,setRows]=useState<Part[]>([]);
  const [error,setError]=useState(false);
  const [search,setSearch]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/visits/"+id+"/cost-report",{signal:controller.signal}).then(async res=>{
      if(!res.ok) throw Error();
      const data:Review=await res.json();
      setReview(data);
      setRows(data.parts.filter(p=>p.quantity>0));
    }).catch(()=>{if(!controller.signal.aborted)setError(true)});
    return ()=>controller.abort();
  },[id]);
  function change(id:string,n:number){
    setRows(rows.map(p=>p.id===id?{...p,quantity:Math.max(0,Number(n.toFixed(5)))}:p));
  }
  const used=rows.filter(p=>p.quantity>0);
  return <div className="fixed inset-0 z-[120] grid place-items-center bg-black/50 p-3">
    <form role="dialog" aria-modal="true" aria-label="Visit cost report" className="max-h-[90dvh] w-full min-w-0 max-w-lg space-y-4 overflow-y-auto rounded-xl bg-background p-5 shadow-xl"
      onSubmit={e=>{e.preventDefault();if(review&&!busy&&!search.trim())submit({confirmed:true,version:review.version,items:used.map(({id,quantity})=>({id,quantity}))})}}>
      <h2 className="text-lg font-semibold">Visit cost report</h2>
      {!review ? <p>{error?"Could not load materials. Close and try again.":"Loading materials…"}</p>:<>
        <p className="text-sm">Confirm what you used. Labor comes from tracked time.</p>
        {rows.map(p=><div key={p.id} className="space-y-1 border-t pt-2 text-sm [overflow-wrap:anywhere]">
          <strong>{p.name}</strong>
          <p>Expected {review.parts.find(x=>x.id===p.id)?.quantity}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="size-10 rounded border" onClick={()=>change(p.id,p.quantity-1)}>−</button>
            <input aria-label={"Used "+p.name} type="number" className="w-20 rounded border p-2" min="0" max="100000" step="0.00001" value={p.quantity||""} placeholder="0" onChange={e=>change(p.id,Number(e.target.value))}/>
            <button type="button" className="size-10 rounded border" onClick={()=>change(p.id,p.quantity+1)}>+</button>
            <button type="button" onClick={()=>setRows(rows.filter(x=>x.id!==p.id))}>Remove</button>
          </div>
        </div>)}
        <input type="search" className="w-full rounded border p-2" placeholder="Search materials to add" value={search} onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} onChange={e=>setSearch(e.target.value)}/>
        {search.trim() && <div className="max-h-48 overflow-y-auto">{review.parts.filter(p=>!rows.some(x=>x.id===p.id)&&p.name.toLowerCase().includes(search.trim().toLowerCase())).map(p=>
          <button type="button" className="block w-full border-b py-2 text-left text-sm" key={p.id} onClick={()=>{setRows([...rows,{...p,quantity:1}]);setSearch("")}}>+ {p.name}</button>)}</div>}
      </>}
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
        <button className="rounded bg-primary p-3 text-primary-foreground" disabled={!review||busy||!!search.trim()}>{used.length?"Submit report and finish":"Confirm no materials and finish"}</button>
      </div>
    </form>
  </div>
}
