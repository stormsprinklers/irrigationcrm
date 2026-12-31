import type {Prisma} from "@prisma/client";
import {defaultSiteRules,siteRulesSchema} from "./sitePricing";

export async function installationPricing(db:Prisma.TransactionClient,companyId:string){
  const [row]=await db.$queryRaw<{site_rules:unknown}[]>`
    SELECT site_rules FROM radar_installation_pricing WHERE company_id=${companyId}`;
  return row ? siteRulesSchema.parse(row.site_rules) : defaultSiteRules;
}
