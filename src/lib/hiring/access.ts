import {prisma} from "@/lib/prisma";
import {canAccessHiring} from "./permissions";
type Actor={id:string;companyId:string;role:string};
export async function hiringScope(user:Actor) {
  if (canAccessHiring(user.role)) return {companyId:user.companyId};
  const roles = user.role==="CSR" ? await prisma.hiringRoleAssignment.findMany({
    where:{companyId:user.companyId,hiringManagerUserId:user.id,hiringManager:{status:"ACTIVE",companyId:user.companyId}},select:{jobSlug:true}
  }) : [];
  return roles.length ? {companyId:user.companyId,jobSlug:{in:roles.map(r=>r.jobSlug)}} : null;
}
export async function assigned(user:Actor,jobSlug:string) {
  if(user.role==="ADMIN")return true;
  return Boolean(await prisma.hiringRoleAssignment.findFirst({where:{companyId:user.companyId,jobSlug,hiringManagerUserId:user.id}}));
}
