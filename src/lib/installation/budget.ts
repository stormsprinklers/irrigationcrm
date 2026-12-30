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
  tasks:z.array(z.object({id:taskId,seconds:z.number().nonnegative().max(360000000)}).strict()).min(2).max(ids.length),
  parts:z.array(z.object({
    name:z.string().trim().min(1).max(250),unit:z.enum(["count","ft","can"]),
    quantity:z.number().positive().max(100000),unitCost:z.number().nonnegative().max(1000000)
  }).strict()).min(1).max(1500),
}).strict().refine(b=>{
  const included=new Set(b.tasks.map(t=>t.id));
  return included.size===b.tasks.length && included.has("estimate") && included.has("walkthrough");
}).transform(b=>({...b,tasks:[...b.tasks].sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id))}));
export type Budget=z.infer<typeof budgetSchema>;
export const materialCents=(parts:{quantity:number;unitCost:number|null}[])=>parts.some(p=>p.unitCost==null)
  ?null:parts.reduce((sum,p)=>sum+Math.round(p.quantity*p.unitCost!*100),0);
