import {requireSessionUser, forbiddenResponse, notFoundResponse} from "@/lib/api-auth";
import {assigned,hiringScope} from "@/lib/hiring/access";
import {unseal} from "@/lib/hiring/private";
import {prisma} from "@/lib/prisma";

export async function GET(_:Request,{params}:{params:Promise<{id:string}>}) {
  const user=await requireSessionUser();
  const {id}=await params;
  const scope=await hiringScope(user);
  if(!scope || user.trueRole) return forbiddenResponse();
  const applicant=await prisma.jobApplicant.findFirst({where:{...scope,id},select:{jobSlug:true}});
  if(!applicant || !await assigned(user,applicant.jobSlug))return notFoundResponse();
  const [doc]=await prisma.$queryRaw<{encrypted_photo:string}[]>`SELECT encrypted_photo FROM hiring_documents WHERE applicant_id=${id} AND expires_at>now()`;
  if(!doc)return notFoundResponse();
  const bytes=Buffer.from(unseal(doc.encrypted_photo,user.companyId+":"+id),"base64");
  return new Response(new Uint8Array(bytes),{headers:{"Content-Type":"image/jpeg","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'"}});
}
