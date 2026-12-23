import {prisma} from "@/lib/prisma";
import {annualPrice} from "./billing";
import type {Prisma} from "@prisma/client";

export function validOption(body:Record<string,unknown>){
  return ["extraZonePrice","saleCommission","basePrice","includedZones"].every(key=>{
    const n=body[key];
    return n===undefined || (typeof n==="number" && Number.isFinite(n) && n>=0 && n<1000000 &&
      (key!=="includedZones" || Number.isInteger(n)));
  });
}

// Freeze all contract dependencies, including the visit and discount definitions.
export async function freezeOption(tx:Prisma.TransactionClient,companyId:string,id:string,zones?:number){
  const option=await tx.maintenancePlanTemplate.findFirstOrThrow({
    where:{id,companyId,sourceOptionId:null},include:{addons:true,discounts:true,visitTemplates:true}
  });
  if(zones!==undefined && !option.active) throw Error("Plan unavailable");
  const {id:sourceOptionId,addons,discounts,visitTemplates,createdAt,updatedAt,stripePriceIds,...fields}=option;
  const copy=await tx.maintenancePlanTemplate.create({data:{
    ...fields,sourceOptionId,active:false,
    basePrice:annualPrice(option,zones??option.includedZones),
    discounts:{create:discounts.map(({id,templateId,...data})=>data)}
  }});
  const ids=new Map<string,string>();
  for(const {id,templateId,...data} of addons){
    const item=await tx.maintenancePlanAddon.create({data:{...data,templateId:copy.id}});
    ids.set(id,item.id);
  }
  for(const {id,templateId,...data} of visitTemplates){
    const item=await tx.maintenancePlanVisitTemplate.create({data:{...data,templateId:copy.id}});
    ids.set(id,item.id);
  }
  return {copy,ids};
}

export async function preserveExisting(companyId:string,id:string){
  await prisma.$transaction(async tx=>{
    const rows=await tx.maintenancePlanEnrollment.findMany({where:{companyId,templateId:id}});
    if(!rows.length)return;
    const {copy,ids}=await freezeOption(tx,companyId,id);
    for(const row of rows){
      await tx.maintenancePlanEnrollment.update({where:{id:row.id},data:{
        templateId:copy.id,selectedAddonIds:row.selectedAddonIds.map(key=>ids.get(key)??key)
      }});
      for(const [from,to] of ids)await tx.maintenancePlanVisit.updateMany({
        where:{enrollmentId:row.id,visitTemplateId:from},data:{visitTemplateId:to}
      });
    }
  },{timeout:60000});
}
