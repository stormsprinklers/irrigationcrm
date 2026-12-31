import { installationCompany } from "@/lib/installation/company";
import {installationPricing} from "@/lib/installation/pricing";
import {siteRulesSchema} from "@/lib/installation/sitePricing";
import {randomUUID} from "node:crypto";
import {del} from "@vercel/blob";
import {prisma} from "@/lib/prisma";
import {installationUser} from "@/lib/installation/session";
import {uploadPrivateBlob} from "@/lib/blob/storage";
import {guide,revision,insurance} from "@/lib/installation/documents";

async function admin(req:Request){
  const user=await installationUser(req).catch(()=>null);
  if(user?.role!=="ADMIN" || user.trueRole || user.companyId!==installationCompany()) return;
  return user;
}
export async function GET(req:Request){
  const user=await admin(req);
  if(!user) return new Response(null,{status:403});
  const headers={"Cache-Control":"private, no-store"};
  if(new URL(req.url).searchParams.has("guide"))
    return new Response(new Uint8Array(await guide()),{headers:{...headers,"Content-Type":"application/pdf"}});
  const current=await insurance();
  const siteRules=await installationPricing(prisma,user.companyId);
  return Response.json({siteRules,expires:current?.expires,current:current?.current,approved:current?.approved,revision:await revision()},{headers});
}

export async function POST(req:Request){
  const user=await admin(req);
  if(!user) return new Response(null,{status:403});
  if(req.headers.get("content-type")?.split(";")[0]==="application/json"){
    const rules=siteRulesSchema.safeParse(await req.json().catch(()=>null));
    if(!rules.success)return new Response(null,{status:422});
    await prisma.$executeRaw`INSERT INTO radar_installation_pricing(company_id,site_rules,updated_by)
      VALUES(${user.companyId},${JSON.stringify(rules.data)}::jsonb,${user.id})
      ON CONFLICT(company_id) DO UPDATE SET site_rules=excluded.site_rules,
      updated_by=excluded.updated_by, updated_at=now()`;
    return Response.json({ok:true});
  }
  const form=await req.formData();
  const expires=String(form.get("expires"));
  const file=form.get("coi");
  const hash=await revision();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(expires) || !(Date.parse(expires)>Date.now()) ||
    form.get("approved")!==hash || !(file instanceof File) || file.type!=="application/pdf" ||
    file.size>3800000 || file.size<100) return new Response(null,{status:400});
  const data=Buffer.from(await file.arrayBuffer()).toString("latin1");
  if(!data.startsWith("%PDF-") || !data.trimEnd().endsWith("%%EOF") ||
    /\/(?:JavaScript|JS|Launch|EmbeddedFile|RichMedia|XFA)\b/i.test(data)) return new Response(null,{status:422});
  const blob=await uploadPrivateBlob("insurance/"+user.companyId+"/"+randomUUID()+".pdf",file,{contentType:file.type});
  try{
    await prisma.$executeRaw`INSERT INTO radar_installation_insurance(company_id,blob_url,expires,guide_hash,approved_by)
      VALUES(${user.companyId},${blob.url},${expires}::date,${hash},${user.id})
      ON CONFLICT(company_id) DO UPDATE SET blob_url=excluded.blob_url,expires=excluded.expires,
      guide_hash=excluded.guide_hash,approved_by=excluded.approved_by,approved_at=now()`;
    return Response.json({ok:true});
  }catch{
    await del(blob.url).catch(()=>undefined);
    return new Response(null,{status:503});
  }
}
