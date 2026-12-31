import { timingSafeEqual, randomUUID } from "node:crypto";
import {guide as readGuide} from "@/lib/installation/documents";
import { get, del } from "@vercel/blob";
import { prisma } from "@/lib/prisma";
import { uploadPrivateBlob } from "@/lib/blob/storage";
import { computeTotals, sumDiscounts, sumLineItems } from "@/lib/visits/totals";
import { authorize, checkTarget, digest, enabled, opaque } from "@/lib/installation/access";
import {installationPricing} from "@/lib/installation/pricing";
import {budgetSchema,matchesSitePricing} from "@/lib/installation/budget";
import { packageSchema, isDesignSheet } from "@/lib/installation/contract";
import catalog from "@/lib/installation/installation-services.json";

const reply = (status:number, data:object={}) => Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const cleanup = async (urls:string[]) => {
  if (urls.length) await del(urls).catch(()=>undefined);
};

export async function POST(request:Request) {
  const auth=Buffer.from(request.headers.get("authorization")||"");
  const expected=Buffer.from("Bearer "+process.env.INSTALL_BRIDGE_KEY);
  if (!enabled() || auth.length!==expected.length || !timingSafeEqual(auth,expected)) return reply(403);
  const uploads:string[]=[];
  try {
    const action=request.headers.get("x-install-action");
    const access=await authorize(request.headers.get("x-install-token")||"",action==="exchange");
    if(!access) return reply(403);
    const {hash,grant,context,session}=access;
    if(action==="exchange") {
      const token=opaque();
      const count=await prisma.$executeRaw`UPDATE radar_installation SET digest=${digest(token)}, phase='editing',
        expires_at=now()+interval '2 hours' WHERE digest=${hash} AND phase='launch' AND expires_at>now()`;
      return count===1 ? reply(200,{token}) : reply(409);
    }
    if(action==="context") return reply(200,{...context,siteRules:await installationPricing(prisma,grant.company_id)});
    if(action==="ping") {
      const updated=await prisma.mobileSession.updateMany({where:session,data:{lastUsedAt:new Date()}});
      return reply(updated.count===1?200:403);
    }
    if(action!=="import" || Number(request.headers.get("content-length"))>4000000) return reply(400);
    const form=await request.formData();
    const parsed=packageSchema.safeParse(JSON.parse(String(form.get("payload"))));
    const internal=budgetSchema.safeParse(JSON.parse(String(form.get("internal"))));
    if(!internal.success || internal.data.estimatorId!==undefined || internal.data.sourceVisitId!==undefined) return reply(422);
    const plan=form.get("plan");
    if(!parsed.success || !(plan instanceof File) || plan.size>3800000 ||
       !isDesignSheet(Buffer.from(await plan.arrayBuffer()))) return reply(422);
    const {zones,services}=parsed.data;
    const {company_id:companyId,estimate_id:estimateId,option_id:optionId}=grant;
    if(!matchesSitePricing(internal.data,services,await installationPricing(prisma,companyId))) return reply(412);
    const coi=await get(access.certificate.blob_url,{access:"private"});
    if(coi?.statusCode!==200 || !coi.stream) return reply(503);
    const insurance=Buffer.from(await new Response(coi.stream).arrayBuffer());
    if(insurance.toString("ascii",0,5)!=="%PDF-") return reply(503);
    const guide=await readGuide();
    const attachments:{id:string;estimateId:string;blobUrl:string;fileName:string;mimeType:string}[]=[];
    for(const [id,fileName,body] of [
      ["install_coi_"+digest(estimateId),"Certificate of Insurance.pdf",insurance],
      ["install_guide_"+digest(estimateId),"15 Questions.pdf",guide],
      ["install_plan_"+digest(optionId),"Irrigation Design "+context.option+".pdf",plan],
    ] as const) {
      const mimeType="application/pdf";
      const blob=await uploadPrivateBlob("estimates/"+companyId+"/"+estimateId+"/"+randomUUID()+".pdf",body,{contentType:mimeType});
      uploads.push(blob.url);
      attachments.push({id,estimateId,fileName,mimeType,blobUrl:blob.url});
    }

    const replaced=await prisma.$transaction(async tx=>{
      const count=await tx.$executeRaw`UPDATE radar_installation SET phase='complete'
        WHERE digest=${hash} AND phase='editing' AND expires_at>now()`;
      if(count!==1) throw Error();
      await tx.$queryRaw`SELECT id FROM "Estimate" WHERE id=${estimateId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "EstimateOption" WHERE id=${optionId} FOR UPDATE`;
      const verified=await checkTarget(grant,tx);
      if(!verified || verified.target!==grant.target_hash || verified.certificate.blob_url!==access.certificate.blob_url) throw Error();
      if(!matchesSitePricing(internal.data,services,await installationPricing(tx,companyId))) throw Error();
      await tx.$executeRaw`INSERT INTO radar_installation_budget(option_id,company_id,estimate_id,budget)
        VALUES(${optionId},${companyId},${estimateId},${JSON.stringify({...internal.data,estimatorId:grant.user_id,sourceVisitId:verified.sourceVisitId})}::jsonb)
        ON CONFLICT(option_id) DO UPDATE SET budget=excluded.budget,created_at=now()`;
      const slug="designer-installations";
      const category=await tx.priceBookCategory.upsert({where:{companyId_slug:{companyId,slug}},
        create:{companyId,slug,name:"Full Installation"},update:{}});
      await tx.estimateLineItem.deleteMany({where:{estimateId,optionId,id:{startsWith:"install-line-"}}});
      const previous=await tx.estimateLineItem.aggregate({where:{estimateId,optionId},_max:{sortOrder:true}});
      let order=previous._max.sortOrder??0;
      for(const {code,cents} of services) {
        const [title,description,photo]=catalog[code as keyof typeof catalog];
        const info={name:title,description,sku:"INST-"+code.replaceAll("_","-").toUpperCase(),imageUrl:"/installation/"+photo+".avif"};
        const id="install-item-"+digest(companyId+":"+code);
        await tx.priceBookItem.upsert({where:{id},create:{id,...info,categoryId:category.id,
          unitPrice:0,pricingMode:"MANUAL",active:false},update:info});
        await tx.estimateLineItem.create({data:{id:"install-line-"+digest(optionId+":"+code),
          estimateId,optionId,priceBookItemId:id,name:code==="system"?zones+" Zone "+title:title,
          description,quantity:1,unitPrice:cents/100,total:cents/100,sortOrder:++order}});
      }
      const old=await tx.estimateAttachment.findMany({where:{estimateId,id:{in:attachments.map(a=>a.id)}}});
      for(const doc of attachments) await tx.estimateAttachment.upsert({where:{id:doc.id},create:doc,
        update:{blobUrl:doc.blobUrl,fileName:doc.fileName,createdAt:new Date()}});
      const option=await tx.estimateOption.findUniqueOrThrow({where:{id:optionId},include:{lineItems:true,discounts:true}});
      const sub=sumLineItems(option.lineItems);
      const {subtotal,total,discountTotal}=computeTotals(sub,sumDiscounts(sub,option.discounts));
      const data={subtotal,total,discountTotal};
      await tx.estimateOption.update({where:{id:optionId},data});
      const e=await tx.estimate.findUniqueOrThrow({where:{id:estimateId},select:{selectedOptionId:true,
        options:{orderBy:{sortOrder:"asc"},take:1,select:{id:true}}}});
      if((e.selectedOptionId??e.options[0]?.id)===optionId)
        await tx.estimate.update({where:{id:estimateId},data:{...data,selectedOptionId:optionId}});
      return old.map(a=>a.blobUrl);
    },{timeout:20000,isolationLevel:"Serializable"});
    uploads.length=0;
    await cleanup(replaced);
    return reply(200,{ok:true});
  } catch {
    await cleanup(uploads);
    return reply(409);
  }
}
