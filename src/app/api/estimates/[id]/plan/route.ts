import { canAccessFieldCustomerComms } from "@/lib/field/access";
import {NextRequest,NextResponse} from "next/server";
import {Prisma} from "@prisma/client";
import {randomUUID} from "node:crypto";
import {requireSessionUser,forbiddenResponse,badRequestResponse} from "@/lib/api-auth";
import {requireCompanyMaintenancePlans} from "@/lib/maintenance-plans/feature";
import {annualPrice,computePeriodAmount} from "@/lib/maintenance-plans/billing";
import {prisma} from "@/lib/prisma";

type Context={params:Promise<{id:string}>};
export async function GET(request:NextRequest,{params}:Context){
  const user=await requireSessionUser(request);
  if(user.role==="INSTALLER")return forbiddenResponse();
  const {id}=await params;
  const estimate=await prisma.estimate.findFirst({where:{id,companyId:user.companyId},select:{planOffer:true,customerId:true}});
  if(!estimate || !await canAccessFieldCustomerComms(user,estimate.customerId))return forbiddenResponse();
  if(!await requireCompanyMaintenancePlans(user.companyId).then(()=>true,()=>false))return NextResponse.json({plans:[]});
  const plans=await prisma.maintenancePlanTemplate.findMany({
    where:{companyId:user.companyId,active:true,sourceOptionId:null},
    orderBy:{name:"asc"},select:{id:true,name:true,basePrice:true,includedZones:true,extraZonePrice:true,
      allowedBillingFrequencies:true,durationYears:true}
  });
  return NextResponse.json({plans:plans.map(p=>({...p,basePrice:Number(p.basePrice),extraZonePrice:Number(p.extraZonePrice)})),offer:estimate.planOffer});
}

export async function POST(request:NextRequest,{params}:Context){
  const user=await requireSessionUser(request);
  if(!["TECH","CSR","SALES","ADMIN","MANAGER"].includes(user.role))return forbiddenResponse();
  await requireCompanyMaintenancePlans(user.companyId);
  const {id}=await params;
  const where={id,companyId:user.companyId,signedAt:null};
  const estimate=await prisma.estimate.findFirst({where});
  if(!estimate || !["DRAFT","SENT"].includes(estimate.status))return badRequestResponse("Estimate is locked");
  if(!await canAccessFieldCustomerComms(user,estimate.customerId))return forbiddenResponse();
  const body=await request.json();
  let offer:Prisma.InputJsonValue|typeof Prisma.DbNull=Prisma.DbNull;
  if(body.remove!==true){
    if(!estimate.propertyId)return badRequestResponse("Select a property for this estimate first.");
    if(typeof body.id!=="string"||!Number.isInteger(body.zones)||body.zones<1||body.zones>10000)return badRequestResponse("Check plan and zones");
    const plan=await prisma.maintenancePlanTemplate.findFirst({where:{id:body.id,companyId:user.companyId,active:true,sourceOptionId:null}});
    if(!plan||!plan.allowedBillingFrequencies.includes(body.frequency))return badRequestResponse("Plan or frequency unavailable");
    const annual=annualPrice(plan,body.zones);
    offer={version:randomUUID(),id:plan.id,revision:plan.updatedAt.toISOString(),seller:user.id,name:plan.name,
      zones:body.zones,annual,frequency:body.frequency,amount:computePeriodAmount(annual,body.frequency,plan.durationYears),
      terms:plan.termsText||plan.description||plan.name,autoRenew:plan.autoRenewDefault,years:plan.durationYears};
  }
  await prisma.estimate.update({where:{...where,updatedAt:estimate.updatedAt},data:{planOffer:offer}});
  return NextResponse.json({ok:true});
}
