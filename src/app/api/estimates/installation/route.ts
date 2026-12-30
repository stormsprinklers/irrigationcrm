import { installationCompany } from "@/lib/installation/company";
import { insurance } from "@/lib/installation/documents";
import { NextResponse } from "next/server";
import { installationUser, launchSession } from "@/lib/installation/session";
import { prisma } from "@/lib/prisma";
import { checkTarget, digest, enabled, opaque } from "@/lib/installation/access";
import { launchSchema } from "@/lib/installation/contract";

export async function POST(request:Request) {
  const user=await installationUser(request).catch(()=>null);
  if(!user) return new Response(null,{status:401});
  if(user.trueRole || (installationCompany() && user.companyId!==installationCompany())) return new Response(null,{status:403});
  const body=launchSchema.safeParse(await request.json().catch(()=>null));
  if(!body.success) return new Response(null,{status:400});
  const {estimateId}=body.data;
  if(!enabled()) return NextResponse.json({error:"Full Installation is not configured. Check the COI, guide and connection settings."},{status:503});
  try {
    const certificate=await insurance();
    if(!certificate?.current || !certificate.approved) return NextResponse.json({error:"An admin must approve the guide and current COI in Settings → Integrations."},{status:503});
    let optionId=body.data.optionId;
    if(!optionId){
      const options=await prisma.estimateOption.findMany({where:{estimateId,estimate:{companyId:user.companyId}},select:{id:true},take:2});
      if(options.length!==1) return NextResponse.json({error:"Select a draft option first."},{status:400});
      optionId=options[0].id;
    }
    const destination=new URL("/api/radar/open",process.env.INSTALL_DESIGNER_ORIGIN);
    if(destination.protocol!=="https:" || destination.origin!==process.env.INSTALL_DESIGNER_ORIGIN) throw Error();
    const sessionId=await launchSession(request,user);
    const check=await checkTarget({company_id:user.companyId,user_id:user.id,session_id:sessionId,estimate_id:estimateId,option_id:optionId});
    if(!check) return NextResponse.json({error:"Choose an accessible, unsent draft option with a service address."},{status:403});
    const ticket=opaque();
    await prisma.$transaction([
      prisma.$executeRaw`DELETE FROM radar_installation WHERE expires_at < now()`,
      prisma.$executeRaw`INSERT INTO radar_installation
        (digest,phase,company_id,user_id,session_id,estimate_id,option_id,target_hash,expires_at)
        VALUES(${digest(ticket)},'launch',${user.companyId},${user.id},${sessionId},${estimateId},${optionId},${check.target},now()+interval '60 seconds')`,
    ]);
    return NextResponse.json({ticket,url:destination.href},{headers:{"Cache-Control":"private, no-store"}});
  } catch {return NextResponse.json({error:"Could not start Full Installation."},{status:503});}
}
