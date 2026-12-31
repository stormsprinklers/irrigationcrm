import {siteAllowances} from "@/lib/installation/budget";
import {readWork} from "@/lib/installation/work";
import type { Prisma } from "@prisma/client";
import {createHash} from "node:crypto";
import {parseVisitContractorCostItems} from "./job-costs";

export async function materialReview(db:Prisma.TransactionClient, companyId:string, id:string) {
  const visit=await db.visit.findFirstOrThrow({where:{id,companyId},select:{
    designExportMetadata:true,estimateId:true,
    lineItems:{orderBy:{id:"asc"},select:{quantity:true,priceBookItem:{select:{
      id:true,type:true,name:true,otherDirectCost:true,category:{select:{companyId:true}},
      serviceMaterials:{select:{materialItemId:true,quantity:true}}
    }}}}
  }});
  const expenses=new Map<string,{name:string,quantity:number,unitCost:number,id:string}>();
  const quantities=new Map<string,number>();
  function add(key:string,n:number){if(n>0) quantities.set(key,(quantities.get(key)??0)+n)}
  for(const line of visit.lineItems){
    const item=line.priceBookItem;
    if(!item || item.category.companyId!==companyId) continue;
    if(Number(item.otherDirectCost)>0 && Number(line.quantity)>0) {
      expenses.set(item.id,{id:"expense-"+item.id,name:item.name+" · other direct cost",
        quantity:Number(line.quantity)+(expenses.get(item.id)?.quantity??0),unitCost:Number(item.otherDirectCost)});
    }
    if(item.type==="MATERIAL") add(item.id,Number(line.quantity));
    for(const link of item.serviceMaterials) add(link.materialItemId,Number(line.quantity)*Number(link.quantity));
  }
  const catalog=await db.priceBookItem.findMany({where:{category:{companyId},type:"MATERIAL",
    OR:[{active:true},{id:{in:[...quantities.keys()]}}]},orderBy:[{name:"asc"},{id:"asc"}],
    select:{id:true,name:true,sku:true,unitCost:true,unit:true}});
  const parts=catalog.map(m=>({id:m.id,name:[m.name,m.sku,m.unit].filter(Boolean).join(" · "),
    quantity:Number((quantities.get(m.id)??0).toFixed(5)),unitCost:m.unitCost==null?null:Number(m.unitCost)}));
  if(visit.estimateId){
    const work=await readWork(db,companyId,id);
    if(work)parts.push(...siteAllowances(work.budget));
    work?.budget.parts.forEach((p,index)=>parts.push({id:"design-"+index,
      name:p.name+(p.unit==="count"?"":" · "+p.unit),quantity:Number(p.quantity.toFixed(5)),unitCost:p.unitCost}));
  }
  parts.push(...expenses.values());
  for(const m of parseVisitContractorCostItems(visit.designExportMetadata)){
    parts.push({id:"legacy-"+m.id,name:m.name,quantity:m.quantity,unitCost:m.unitCost});
  }
  const expected=parts.filter(p=>p.quantity>0);
  const version=createHash("sha256").update(JSON.stringify([id,expected.map(p=>[p.id,p.quantity])])).digest("hex");
  return {parts,expected,version};
}

export function validateReport(review:Awaited<ReturnType<typeof materialReview>>, raw:unknown){
  const body=raw as {confirmed?:unknown,items?:unknown,version?:unknown};
  if(body?.confirmed!==true || body.version!==review.version || !Array.isArray(body.items)) return null;
  const options=new Map(review.parts.map(p=>[p.id,p]));
  const actual=[];
  for(const row of body.items){
    const part=options.get(row?.id);
    if(!part || !Number.isFinite(row.quantity) || row.quantity<=0 || row.quantity>100000) return null;
    options.delete(part.id);
    const quantity=Number(row.quantity.toFixed(5));
    if(!quantity)return null;
    actual.push({...part,quantity});
  }
  return {expected:review.expected,actual};
}
