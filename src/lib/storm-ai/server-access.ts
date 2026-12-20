import { prisma } from "@/lib/prisma";
import { hasStormAiAccess } from "./access";
import type { SessionUser } from "@/lib/api-auth";
export async function stormAiEnabled(user: SessionUser) {
  if (!hasStormAiAccess(user.role)) return false;
  const company = await prisma.company.findUnique({where:{id:user.companyId}, select:{showStormAiFab:true}});
  return company?.showStormAiFab === true;
}
