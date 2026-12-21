import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";
import { fieldVisitAssigneeWhere } from "@/lib/field/access";
import { getAppBaseUrl } from "@/lib/app-url";
import { parseOperation } from "./operations";
import type { Prisma } from "@prisma/client";

export function owner(user: SessionUser) {
  return { companyId:user.companyId, userId:user.id, role:user.role };
}
export function reviewCutoff() {
  return new Date(Date.now() - 15 * 60_000);
}
export function pending(user: SessionUser) {
  return { ...owner(user), state:"pending", createdAt:{ gt:reviewCutoff() } };
}
export async function reviewDetails(user: SessionUser, operation:string, input:unknown) {
  const payload = parseOperation(user.role,operation,input);
  const {companyId} = user;
  const id = (key:string) => String(payload[key]);
  const records:Record<string,unknown> = {};
  let customerId = payload.customerId ? id("customerId") : undefined;
  const field = user.role === "INSTALLER" || user.role === "TECH";
  if (payload.visitId) {
    const visit = await prisma.visit.findFirstOrThrow({
      where:{ ...(field ? await fieldVisitAssigneeWhere(companyId,user.id) : {companyId}), id:id("visitId") },
      select:{title:true,startAt:true,endAt:true,status:true,assignedUserId:true,updatedAt:true,customerId:true,
        invoices: ["record_payment","create_invoice"].includes(operation) ?
          {where:{companyId},orderBy:{id:"asc"},select:{invoiceNumber:true,total:true,updatedAt:true,status:true,
            payments:{orderBy:{id:"asc"},select:{amount:true,paidAt:true,refundedAt:true}}}} : false,
        lineItems: ["record_payment","create_invoice"].includes(operation) ?
          {orderBy:{id:"asc"},select:{name:true,quantity:true,total:true}} : false}
    });
    records.visit = visit;
    if (!field) customerId = visit.customerId ?? undefined;
  }
  if (payload.invoiceId) {
    const invoice = await prisma.invoice.findFirstOrThrow({where:{companyId,id:id("invoiceId")},
      select:{invoiceNumber:true,customerId:true,total:true,status:true,updatedAt:true}});
    records.invoice = invoice;
    customerId = invoice.customerId;
  }
  if (payload.estimateId) {
    const estimate = await prisma.estimate.findFirstOrThrow({where:{companyId,id:id("estimateId")},
      select:{estimateNumber:true,customerId:true,total:true,status:true,updatedAt:true}});
    records.estimate = estimate;
    customerId = estimate.customerId;
  }
  if (customerId) {
    const customer = await prisma.customer.findFirstOrThrow({where:{companyId,id:customerId},
      select:{name:true,phone:true,email:true,address:true,city:true,zip:true,updatedAt:true}});
    records.customer = customer;
    if (operation==="send_email" && !customer.email) throw Error("Missing email");
    if (["call_customer","send_sms"].includes(operation) && !customer.phone?.match(/^\+?[0-9 ()-]{7,24}$/)) throw Error("Missing phone");
  }
  if (payload.propertyId) records.property = await prisma.customerProperty.findFirstOrThrow({
    where:{companyId,customerId,id:id("propertyId")}, select:{address:true,updatedAt:true}});
  if (payload.assignedUserId) records.technician = await prisma.user.findFirstOrThrow({
    where:{companyId,id:id("assignedUserId"),status:"ACTIVE",role:{in:["TECH","INSTALLER"]}},select:{name:true}});
  if (payload.employeeId) records.employee = await prisma.user.findFirstOrThrow({
    where:{companyId,id:id("employeeId"),status:"ACTIVE",systemKind:null},select:{name:true}});
  if (payload.vehicleId) records.vehicle = await prisma.vehicle.findFirstOrThrow({
    where:{companyId,id:id("vehicleId")},select:{make:true,model:true,updatedAt:true}});
  if (payload.templateId) records.plan = await prisma.maintenancePlanTemplate.findFirstOrThrow({
    where:{companyId,id:id("templateId"),active:true},select:{name:true,basePrice:true,updatedAt:true}});
  if (payload.itemId) records.item = await prisma.priceBookItem.findFirstOrThrow({
    where:{category:{companyId},id:id("itemId")},select:{name:true,unitPrice:true,updatedAt:true}});
  return {payload,snapshot:JSON.parse(JSON.stringify(records)) as Prisma.JsonObject};
}
export async function propose(user:SessionUser,operation:string,input:unknown,source:"Radar"|"ChatGPT") {
  const details = await reviewDetails(user,operation,input);
  const row = await prisma.stormAiReview.create({data:{...owner(user),operation,source,...details}});
  return { status:"Pending review. Nothing executed.", reviewUrl:getAppBaseUrl()+"/storm-ai/review?id="+row.id };
}
