"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import type {Command,Progress,costSummary} from "@/lib/installation/progress";
import {Button} from "@/components/ui/button";

type Report=ReturnType<typeof costSummary>&{payrollCents:number|null};
type Data={job:(Progress&{canControl:boolean})|null;report?:Report};
const dollars=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const money=(n:number|null)=>n==null?"—":dollars.format(n/100);
const hours=(n:number|null)=>n==null?"—":(n/3600).toFixed(2)+" h";

export function InstallationChecklist({id,status}:{id:string;status:string}){
  const url="/api/visits/"+encodeURIComponent(id)+"/installation";
  const [data,setData]=useState<Data>();
  const [crew,setCrew]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [offline,setOffline]=useState(false);
  const [now,setNow]=useState(0);
  const stamp=useRef(0);
  const sequence=useRef(0);
  const refresh=useCallback(async()=>{
    const seq=++sequence.current;
    try{
      const response=await fetch(url,{cache:"no-store"});
      if(seq!==sequence.current)return;
      if(response.status===403){setData({job:null});return;}
      if(!response.ok)throw Error();
      const result:Data=await response.json();
      if(seq!==sequence.current)return;
      setData(result);setOffline(false);stamp.current=Date.now();setNow(stamp.current);
    }catch{if(seq===sequence.current)setOffline(true);}
  },[url]);
  useEffect(()=>{void refresh();window.addEventListener("focus",refresh);
    return ()=>{sequence.current++;window.removeEventListener("focus",refresh);};},[refresh,status]);
  const job=data?.job,report=data?.report;
  const current=job?.tasks.find(t=>t.id===job.current);
  useEffect(()=>{
    if(!job || job.complete)return;
    const poll=setInterval(()=>{if(!document.hidden)void refresh();},20000);
    const clock=setInterval(()=>setNow(Date.now()),1000);
    return ()=>{clearInterval(poll);clearInterval(clock);};
  },[job,refresh]);
  const savedSize=job?.tasks.filter(t=>t.crew>0).at(-1)?.crew;
  const size=crew || String(savedSize||1);
  async function send(action:Command["action"],task=current){
    if(!task||!job||busy)return;
    const body:Command={version:job.version,task:task.id,action};
    if(action==="start"||action==="resize")body.crew=Number(size);
    if(action==="correct"){
      const answer=prompt("Correct total man-hours for "+task.label,((task.actualSeconds??0)/3600).toFixed(2));
      if(!answer?.trim()||!Number.isFinite(Number(answer)))return;
      const reason=prompt("Reason for the adjustment (saved in the history)");
      if(!reason?.trim())return;
      body.hours=Number(answer);body.reason=reason;
    }
    setBusy(true);setError("");
    try{
      const response=await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      if(!response.ok)setError((await response.json()).error||"Refresh the checklist before trying again.");
      else setCrew("");
    }catch{setError("Update unconfirmed. Refresh and check the timer before trying again.");}
    finally{await refresh();setBusy(false);}
  }
  if(!job)return offline?<button onClick={refresh}>Retry loading installation tasks</button>:null;
  const rows=job.tasks.filter(t=>t.id!=="estimate");
  const estimate=job.tasks.find(t=>t.id==="estimate");
  const elapsed=(t:typeof rows[number])=>t.actualSeconds==null?null:t.actualSeconds+(t.running?Math.max(0,now-stamp.current)*t.crew/1000:0);
  const expectedCost=(s:number|null)=>report&&s!=null?Math.round(s/3600*report.rateCents):null;
  return <section className="space-y-4 rounded-xl border bg-white p-4 text-sm">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-base font-semibold">Installation checklist · {rows.filter(t=>t.done).length}/{rows.length}</h2>
      <button onClick={refresh} className="underline">Refresh</button>
    </div>
    {offline&&<p role="alert">Offline. Timer changes require a connection. Refresh to reconnect.</p>}
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {current?<div className="space-y-3 rounded-lg bg-teal-50 p-3">
      <b>{current.label} · {hours(elapsed(current))} worked</b>
      {status!=="IN_PROGRESS"?<p>Start or resume the visit to track this step.</p>:current.running&&!job.canControl?
        <p>Running for {current.crew} people. The lead controls this step.</p>:
        <fieldset disabled={busy||offline} className="flex flex-wrap items-center gap-2">
          <label>People working <input type="number" min={1} max={100} value={size} onChange={e=>setCrew(e.target.value)} className="w-16 rounded border bg-white p-2"/></label>
          {current.running?<><span>Timing {current.crew}</span>
            {Number(size)!==current.crew&&<Button variant="outline" onClick={()=>send("resize")}>Apply size</Button>}
            <Button variant="outline" onClick={()=>send("pause")}>Pause</Button>
            <Button onClick={()=>send("complete")}>✓ Complete step</Button></>:
            <Button onClick={()=>send("start")}>{current.crew?"Resume":"Start step"}</Button>}
        </fieldset>}
    </div>:<p className="font-semibold text-teal-800">All installation steps complete</p>}
    <div className="overflow-x-auto"><table className="w-full text-right text-sm tabular-nums">
      <thead><tr><th className="text-left">Task</th><th>Planned</th><th>Worked</th>{report&&<><th>Budget</th><th>Actual</th></>}</tr></thead>
      <tbody>{rows.map(t=><tr key={t.id} className={"border-t "+(t.id===job.current?"font-semibold text-teal-800":"")}>
        <td className="py-2 text-left">{t.done?"✓ ":t.running?"● ":"○ "}{t.label}
          {report&&(t.done||(!t.running&&t.crew>0))&&<button disabled={busy||offline} className="ml-2 text-xs underline" onClick={()=>send("correct",t)}>Correct</button>}</td>
        <td>{hours(t.expectedSeconds)}</td><td>{hours(elapsed(t))}</td>
        {report&&<><td>{money(expectedCost(t.expectedSeconds))}</td><td>{money(expectedCost(elapsed(t)))}</td></>}
      </tr>)}</tbody>
      {report&&<tfoot className="border-t font-semibold">
        <tr><td className="py-2 text-left">Crew labor</td><td>{hours(report.estimated)}</td><td>{hours(report.measured)}</td><td>{money(report.expected)}</td><td>{money(report.actual)}</td></tr>
        <tr><td colSpan={3} className="text-left">Materials</td><td>{money(report.material)}</td><td>{money(report.used)}</td></tr>
        {!!report.landscape?.length&&<tr><td colSpan={3} className="text-left">Equipment, fuel &amp; disposal</td><td>{money(report.equipment)}</td><td>{money(report.equipmentUsed)}</td></tr>}
        <tr><td colSpan={3} className="text-left">Field cost</td><td>{money(report.total)}</td><td>{money(report.spent)}</td></tr>
        {estimate&&<tr><td className="text-left">Estimate visit</td><td>{hours(estimate.expectedSeconds)}</td><td>{hours(estimate.actualSeconds)}</td><td>{money(expectedCost(estimate.expectedSeconds))}</td><td>{money(expectedCost(estimate.actualSeconds))}</td></tr>}
        <tr><td colSpan={3} className="py-2 text-left">Job cost</td><td>{money(report.jobExpected)}</td><td>{money(report.jobActual)}</td></tr>
      </tfoot>}
    </table></div>
    {report?.landscape?.length ? <details>
      <summary className="cursor-pointer font-medium">Landscape costs by step</summary>
      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        {report.landscape.map(row=><div key={row.id} className="rounded-lg border p-3">
          <h3 className="font-semibold">{row.label} · {row.sqft.toLocaleString("en-US")} sq ft</h3>
          <table className="mt-2 w-full text-right text-xs tabular-nums">
            <thead><tr><th></th><th>Budget</th><th>Actual</th></tr></thead>
            <tbody>{([["Materials","materials"],["Labor","labor"],["Equipment, fuel & disposal","equipment"],["Total","total"]] as const)
              .map(([name,key])=><tr key={key} className={key==="total"?"border-t font-semibold":""}>
                <td className="py-1 text-left">{name}</td>
                <td>{money(row.budget[key])}</td><td>{money(row[key])}</td>
              </tr>)}</tbody>
          </table>
        </div>)}
      </div>
    </details>:null}
    {report&&<div className="space-y-1 text-xs text-muted-foreground">
      <p>Labor at {money(report.rateCents)} per man-hour. Recorded visit payroll for comparison {money(report.payrollCents)}.</p>
      {report.difference!=null&&<p className="text-sm font-semibold">Field cost {money(Math.abs(report.difference))} {report.difference>0?"over":report.difference<0?"under":"from"} budget.</p>}
      {estimate?.actualSeconds==null&&<p>Waiting for recorded work on the original estimate visit.</p>}
      {report.used==null&&<p>Final materials need a submitted report and priced quantities.</p>}
      {report.corrections.map((c,i)=><p key={i}>{c.task} adjusted to {c.hours} h · {c.reason}</p>)}
    </div>}
  </section>;
}
