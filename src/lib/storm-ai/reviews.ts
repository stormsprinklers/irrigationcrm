import { ROLE_DESCRIPTIONS, resolveEmployeeDivision } from "@/lib/employees";
import type { Division, UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";
import { fieldVisitAssigneeWhere } from "@/lib/field/access";
import { getAppBaseUrl } from "@/lib/app-url";
import { parseBulk, parseOperation } from "./operations";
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
  if (operation === "google_post") {
    records.google = await (await import("./google-tools")).postSnapshot(companyId, payload);
  }
  if (operation === "create_employee") {
    if (user.trueRole) throw Error("Forbidden");
    const existing = await prisma.user.findFirst({
      where: {companyId, email: {equals: String(payload.email), mode: "insensitive"}}, select: {id:true},
    });
    if (existing) throw Error("Employee email already in use");
    const company = await prisma.company.findUniqueOrThrow({where:{id:companyId}, select:{name:true}});
    const role = payload.role as UserRole;
    records.employee = {
      name: String(payload.firstName) + " " + payload.lastName, company: company.name, role,
      permissions: ROLE_DESCRIPTIONS[role], division:resolveEmployeeDivision(role,payload.division as Division | undefined),
      setupEmail:payload.email, onlineBooking:false,
    };
  }
  let customerId = payload.customerId ? id("customerId") : undefined;
  const field = user.role === "INSTALLER" || user.role === "TECH";
  if (payload.visitId) {
    const visit = await prisma.visit.findFirstOrThrow({
      where:{ ...(field ? await fieldVisitAssigneeWhere(companyId,user.id) : {companyId}), id:id("visitId") },
      select:{title:true,startAt:true,endAt:true,status:true,assignedUserId:true,updatedAt:true,customerId:true}
    });
    records.visit = visit;
    if (!field) customerId = visit.customerId ?? undefined;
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
  if (payload.employeeId && operation === "create_task") records.employee = await prisma.user.findFirstOrThrow({
    where:{companyId,id:id("employeeId"),status:"ACTIVE",systemKind:null},select:{name:true}});
  else if (payload.employeeId) Object.assign(records, await (await import("./staff")).staffSnapshot(user,operation,payload));
  return {payload,snapshot:JSON.parse(JSON.stringify(records)) as Prisma.JsonObject};
}
export async function propose(user:SessionUser,operation:string,input:unknown,source:"Radar"|"ChatGPT") {
  if (user.trueRole) throw Error("Forbidden");
  if (operation==="bulk") {
    const batch=parseBulk(user.role,input);
    const reviews=await Promise.all(batch.items.map(item=>reviewDetails(user,batch.operation,item)));
    const rows=await prisma.$transaction(reviews.map(details=>prisma.stormAiReview.create({
      data:{...owner(user),operation:batch.operation,source,...details},select:{id:true}
    })));
    return {status:"Pending itemized review. Nothing executed.",count:rows.length,
      reviewUrl:getAppBaseUrl()+"/storm-ai/review?ids="+rows.map(row=>row.id).join(",")};
  }
  const details = await reviewDetails(user,operation,input);
  const row = await prisma.stormAiReview.create({data:{...owner(user),operation,source,...details}});
  return { status:"Pending review. Nothing executed.", reviewUrl:getAppBaseUrl()+"/storm-ai/review?id="+row.id };
}
