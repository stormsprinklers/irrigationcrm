import {siteCosts,siteKeys,siteLabels} from "./sitePricing";
import { z } from "zod";
import { type Budget,steps,taskId,materialCents } from "./budget";

export const command=z.object({
  version:z.number().int().nonnegative(),task:taskId,
  action:z.enum(["start","pause","resize","complete","correct"]),
  crew:z.number().int().min(1).max(100).optional(),
  hours:z.number().nonnegative().max(100000).optional(),
  reason:z.string().trim().min(3).max(240).optional(),
}).strict();
export type Command=z.infer<typeof command>;
export type Entry=Command & {at:number;by:string};
export type Work={estimatingSeconds?:number|null;budget:Budget;events:Entry[];option_id:string};
export type Progress=ReturnType<typeof progress>;
export function progress(work:Work,now:number){
  const {budget,events}=work;
  const tasks=budget.tasks.map(t=>{
    let seconds=0,done=t.id==="estimate",started=0,crew=0,corrected=false,known=!done || work.estimatingSeconds!=null;
    if(done)seconds=work.estimatingSeconds??0;
    for(const event of events){
      if(event.task!==t.id)continue;
      if(started) seconds+=Math.max(0,event.at-started)/1000*crew;
      started=0;
      if(event.action==="start"||event.action==="resize"){
        started=event.at;crew=event.crew!;
      }else if(event.action==="complete")done=true;
      else if(event.action==="correct"){seconds=event.hours!*3600;corrected=true;known=true;}
    }
    if(started)seconds+=Math.max(0,now-started)*crew/1000;
    const label=t.site ? steps[t.id]+(t.id==="sod"?"":" · 2–3 in")+" · "+t.site.sqft.toLocaleString("en-US")+" sq ft" : steps[t.id];
    return {id:t.id,label,expectedSeconds:t.seconds,actualSeconds:known?seconds:null,done,
      running:!!started,started,crew,corrected};
  });
  const current=tasks.find(t=>!t.done);
  return {version:events.length,tasks,current:current?.id??null,complete:!current,now};
}

export function lead(work:Work){return work.events.slice().reverse().find(e=>e.action!=="correct")?.by;}
export function apply(work:Work,input:Command,by:string,at:number,manager:boolean):Entry {
  const p=progress(work,at);
  const task=p.tasks.find(t=>t.id===input.task);
  if(!task || input.version!==p.version || at<(work.events.at(-1)?.at??0)) throw Error("Refresh the checklist before continuing.");
  if(task.running && !manager && lead(work)!==by)throw Error("The active crew lead controls this timer. A manager can pause it for a handoff.");
  if(input.action==="correct"){
    if(task.id==="estimate" || !manager || !input.reason || input.hours==null || task.running || (!task.done && !task.crew)) throw Error("Pause first and enter a correction with a reason.");
  } else {
    if(task.id!==p.current)throw Error("Complete tasks in order.");
    if(input.action==="start" && (task.running || !input.crew))throw Error("Enter the number of people working on this task.");
    if(input.action!=="start" && !task.running)throw Error("Start the current task first.");
    if(input.action==="resize" && (!input.crew || input.crew===task.crew))throw Error("Enter the new crew size.");
    if(input.action==="complete" && at<=task.started)throw Error("Check the timer before completing.");
  }
  return {...input,by,at};
}

type Part={id?:string;unitCost:number|null;quantity:number};
export function costSummary(work:Work,p:Progress,actualParts:Part[]|null){
  const rate=work.budget.rateCents;
  const cost=(sec:number|null)=>sec==null?null:Math.round(rate*sec/3600);
  const sum=(values:(number|null)[])=>values.some(n=>n==null)?null:values.reduce<number>((n,v)=>n+v!,0);
  const field=p.tasks.filter(t=>t.id!=="estimate");
  const office=p.tasks.find(t=>t.id==="estimate");
  const estimated=sum(field.map(t=>t.expectedSeconds));
  const measured=sum(field.map(t=>t.actualSeconds));
  const landscape=siteKeys.flatMap(id=>{
    const task=work.budget.tasks.find(t=>t.id===id);
    if(!task?.site)return [];
    const budget=siteCosts(task.site);
    const actual=(kind:string)=>actualParts?materialCents(actualParts.filter(part=>part.id==="site-"+kind+"-"+id)):null;
    const materials=actual("materials"),equipment=actual("equipment");
    const labor=cost(p.tasks.find(t=>t.id===id)?.actualSeconds??null);
    return [{id,label:siteLabels[id],sqft:task.site.sqft,budget,materials,equipment,labor,
      total:p.complete?sum([labor,materials,equipment]):null}];
  });
  const material=sum([materialCents(work.budget.parts),...landscape.map(row=>row.budget.materials)]);
  const equipment=sum(landscape.map(row=>row.budget.equipment));
  const used=actualParts?materialCents(actualParts.filter(part=>!part.id?.startsWith("site-equipment-"))):null;
  const equipmentUsed=actualParts?materialCents(actualParts.filter(part=>part.id?.startsWith("site-equipment-"))):null;
  const expected=cost(estimated),actual=cost(measured);
  const total=sum([expected,material,equipment]),spent=p.complete?sum([actual,used,equipmentUsed]):null;
  const jobExpected=sum([total,cost(office?.expectedSeconds??null)]);
  const jobActual=sum([spent,cost(office?.actualSeconds??null)]);
  return {landscape,equipment,equipmentUsed,jobExpected,jobActual,rateCents:rate,estimated,measured,material,used,expected,actual,total,spent,
    difference:spent==null||total==null?null:spent-total,
    corrections:work.events.filter(e=>e.action==="correct").map(e=>({task:steps[e.task],reason:e.reason,hours:e.hours,by:e.by,at:e.at}))};
}
