import { installationCompany } from "@/lib/installation/company";
import { insurance } from "./documents";
import type { Prisma } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { liveSession } from "./session";
import {fieldVisitAssigneeWhere} from "@/lib/field/access";
import { isFieldRole } from "@/lib/employees";
import { canImport, roles } from "./contract";

export const digest = (s:string) => createHash("sha256").update(s).digest("hex");
export const opaque = () => randomBytes(32).toString("hex");
export const enabled = () => !!(process.env.INSTALL_BRIDGE_KEY && process.env.INSTALL_BRIDGE_KEY.length >= 32 &&
  installationCompany() && process.env.INSTALL_DESIGNER_ORIGIN && process.env.BLOB_READ_WRITE_TOKEN);

export type Grant = {company_id:string;user_id:string;session_id:string;estimate_id:string;option_id:string;target_hash:string};
export async function checkTarget(g:Omit<Grant,"target_hash">,db:Prisma.TransactionClient=prisma) {
  if (!enabled() || g.company_id !== installationCompany()) return;
  const certificate=await insurance(db);
  if(!certificate?.current || !certificate.approved) return;
  const user = await db.user.findFirst({
    where:{id:g.user_id,companyId:g.company_id,status:"ACTIVE",systemKind:null},
    select:{id:true,companyId:true,role:true},
  });
  if (!user || !roles.includes(user.role)) return;
  const session = liveSession({...user,sessionId:g.session_id});
  if (!await db.mobileSession.findFirst({where:session,select:{id:true}})) return;
  const option = await db.estimateOption.findFirst({
    where:{id:g.option_id,estimateId:g.estimate_id,estimate:{companyId:g.company_id}},
    select:{id:true,declinedAt:true,letter:true,estimate:{select:{
      id:true,estimateNumber:true,customerId:true,propertyId:true,visitId:true,status:true,
      signedAt:true,approvedAt:true,signatureBlobUrl:true,sentAt:true,
      customer:{select:{companyId:true,name:true,address:true,city:true,state:true,zip:true}},
      property:{select:{companyId:true,customerId:true,address:true,city:true,state:true,zip:true,latitude:true,longitude:true}},
      visit:{select:{companyId:true,customerId:true,propertyId:true,address:true,city:true,state:true,zip:true}},
    }}},
  });
  if (!option || !canImport(option.estimate,option)) return;
  const e=option.estimate;
  if (e.customer.companyId!==g.company_id || (!e.visitId && isFieldRole(user.role))) return;
  if (e.visitId && (!(await db.visit.findFirst({where:{id:e.visitId,companyId:g.company_id,
      ...(isFieldRole(user.role)?await fieldVisitAssigneeWhere(g.company_id,user.id):{})},select:{id:true}})) || !e.visit ||
      e.visit.companyId!==g.company_id || e.visit.customerId!==e.customerId ||
      (e.propertyId && e.visit.propertyId && e.propertyId!==e.visit.propertyId))) return;
  const property=e.property ?? (e.visit?.propertyId ? await db.customerProperty.findFirst({
    where:{id:e.visit.propertyId,companyId:g.company_id,customerId:e.customerId},
    select:{companyId:true,customerId:true,address:true,city:true,state:true,zip:true,latitude:true,longitude:true},
  }) : null);
  if (property && (property.companyId!==g.company_id || property.customerId!==e.customerId)) return;
  const source = e.visit?.address ? e.visit : property?.address ? property : e.customer;
  const address=[source.address,source.city,source.state,source.zip].filter(Boolean).join(", ");
  if(!source.address?.trim()) return;
  const coords = property?.latitude != null && property.longitude != null &&
    (!e.visit?.address || e.visit.address.trim().toLowerCase()===property.address?.trim().toLowerCase())
    ? {lat:Number(property.latitude),lng:Number(property.longitude)} : null;
  // Stale tabs cannot replace a newer installation on the same option.
  const version=await db.estimateAttachment.findFirst({where:{estimateId:e.id,id:"install_plan_"+digest(option.id)},select:{createdAt:true}});
  const target = digest(JSON.stringify([version?.createdAt,e.customerId,e.visitId,e.propertyId,e.visit?.propertyId,address,option.id]));
  return {sourceVisitId:e.visitId,certificate,target,session,context:{name:e.customer.name,address,coords,option:[e.estimateNumber,option.letter].filter(Boolean).join(" ") || "Installation"}};
}

export async function authorize(token:string, launch=false) {
  if (!/^[a-f0-9]{64}$/.test(token)) return;
  const hash=digest(token);
  const [grant]=await prisma.$queryRaw<Grant[]>`SELECT * FROM radar_installation
    WHERE digest=${hash} AND phase=${launch?"launch":"editing"} AND expires_at>now()`;
  if(!grant) return;
  const checked=await checkTarget(grant);
  if(!checked || checked.target!==grant.target_hash) return;
  return {...checked,grant,hash};
}
