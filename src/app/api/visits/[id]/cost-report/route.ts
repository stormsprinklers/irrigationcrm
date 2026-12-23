import {requireSessionUser,unauthorizedResponse} from "@/lib/api-auth";
import {requireFieldVisitAccess} from "@/lib/field/visit-guard";
import {prisma} from "@/lib/prisma";
import {materialReview} from "@/lib/visits/material-report";

export async function GET(request: Request,{params}:{params:Promise<{id:string}>}){
  const user=await requireSessionUser(request).catch(()=>null);
  if(!user)return unauthorizedResponse();
  const {id}=await params;
  const access=await requireFieldVisitAccess(user,id);
  if(!access.ok)return access.response;
  const {parts,version}=await materialReview(prisma,user.companyId,id);
  return Response.json({version,parts:parts.map(({id,name,quantity})=>({id,name,quantity}))});
}
