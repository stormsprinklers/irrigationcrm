import {extendCents, siteBudgetSchema, siteKeys, priceSite, siteSeconds, siteCosts, siteLabels, type SiteRules} from "./sitePricing";
import {z} from "zod";

// The order is fixed by Radar, not by a phone or by the order of the pricing form.
export const steps={
  estimate:"Estimate job",grade:"Grading and site preparation",
  trench:"Trench",clean:"Clean out trenches",stop:"Install stop and waste",
  backflow:"Install backflow",filter:"Install supply filter",valves:"Install valves",
  pipe:"Install pipe",heads:"Install heads",drip:"Install drip line",timer:"Install controller",
  backfill:"Backfill",soil:"Spread topsoil",sod:"Lay sod",gravel:"Install gravel",mulch:"Install mulch",
  adjust:"Adjust heads",cleanup:"Tamp and clean up",walkthrough:"Final walkthrough",
} as const;
export type Task=keyof typeof steps;
const ids=Object.keys(steps) as Task[];
export const taskId=z.enum(ids);
export const budgetSchema=z.object({
  rateCents:z.number().int().positive().max(9999999),
  estimatorId:z.string().optional(),
  sourceVisitId:z.string().nullable().optional(),
  tasks:z.array(z.object({id:taskId,site:siteBudgetSchema.optional(),seconds:z.number().nonnegative().max(360000000)}).strict()).min(2).max(ids.length),
  parts:z.array(z.object({
    name:z.string().trim().min(1).max(250),unit:z.enum(["count","ft","can"]),
    quantity:z.number().positive().max(100000),unitCost:z.number().nonnegative().max(1000000)
  }).strict()).min(1).max(1500),
}).strict().refine(b=>{
  const included=new Set(b.tasks.map(t=>t.id));
  return b.tasks.every(t=>!t.site || siteKeys.some(id=>id===t.id)) && included.size===b.tasks.length && included.has("estimate") && included.has("walkthrough");
}).transform(b=>({...b,tasks:[...b.tasks].sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id))}));
export type Budget=z.infer<typeof budgetSchema>;
export const materialCents=(parts:{id?:string;quantity:number;unitCost:number|null}[])=>parts.some(p=>p.unitCost==null)
  ?null:parts.reduce((sum,p)=>sum+(p.id?.startsWith("site-") && Number(p.quantity.toFixed(2))===p.quantity
    ? extendCents(p.quantity,p.unitCost!) : Math.round(p.quantity*p.unitCost!*100)),0);

// For new imports each priced service must have a matching private step.
// Existing saved budgets remain readable even when company rates change.
export function matchesSitePricing(budget:Budget,services:{code:string;cents:number}[],rules:SiteRules) {
  return siteKeys.every(id=>{
    const service=services.find(s=>s.code===id);
    const task=budget.tasks.find(t=>t.id===id);
    if(!service && !task)return true;
    if(!service || !task?.site)return false;
    const {site}=task;
    const [line]=priceSite([{id,sqft:site.sqft}],rules);
    return !!line && service.cents===line.cents && site.materials===line.site.materials &&
      site.labor===line.site.labor && site.equipment===line.site.equipment &&
      task.seconds===siteSeconds(site,budget.rateCents);
  });
}

// The finish report stores confirmed quantities and unit costs. Keep these
// separate from irrigation parts so equipment never counts as materials.
export function siteAllowances(budget:Budget){
  return siteKeys.flatMap(id=>{
    const site=budget.tasks.find(t=>t.id===id)?.site;
    if(!site)return [];
    const totals=siteCosts(site);
    return (["materials","equipment"] as const).flatMap(kind=>{
      if(!totals[kind])return [];
      const label=kind==="materials"?"materials":"equipment, fuel & disposal";
      const lot=site.sqft>100000;
      return [{id:"site-"+kind+"-"+id,name:siteLabels[id]+" · "+label+(lot?" · lot":" · sq ft"),
        quantity:lot?1:site.sqft,unitCost:lot?totals[kind]/100:site[kind]}];
    });
  });
}
