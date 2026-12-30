import {requireSessionUser,forbiddenResponse,notFoundResponse,badRequestResponse} from "@/lib/api-auth";
import {assigned} from "@/lib/hiring/access";
import {canManageEmployeeAccounts,resolveEmployeeDivision,parseEmployeeNameFields} from "@/lib/employees";
import {prisma} from "@/lib/prisma";
import {UserRole} from "@prisma/client";

export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
  const user=await requireSessionUser();
  if(!canManageEmployeeAccounts(user.role)||user.trueRole)return forbiddenResponse();
  const {id}=await params;
  const a=await prisma.jobApplicant.findFirst({where:{id,companyId:user.companyId}});
  if(!a || !await assigned(user,a.jobSlug))return notFoundResponse();
  const {role}=await req.json();
  if(![UserRole.TECH,UserRole.INSTALLER,UserRole.CSR,UserRole.SALES].includes(role) && !(user.role==="ADMIN"&&role==="MANAGER"))return forbiddenResponse();
  const meta=(a.metadata??{}) as Record<string,string>;
  if(a.stage==="REJECTED"||meta.employeeId)return badRequestResponse("This application cannot be onboarded.");
  const fields=parseEmployeeNameFields({name:a.name,firstName:meta.firstName,lastName:meta.lastName});
  if("error" in fields)return badRequestResponse(fields.error);
  const email=a.email.trim().toLowerCase();
  try{
    const employee=await prisma.$transaction(async tx=>{
      if(await tx.user.findFirst({where:{companyId:user.companyId,OR:[{email:{equals:email,mode:"insensitive"}},...(a.phone?[{phone:a.phone}]:[])]},select:{id:true}}))return null;
      const created=await tx.user.create({data:{companyId:user.companyId,firstName:fields.firstName,lastName:fields.lastName,name:fields.name,email,phone:a.phone,role,title:a.jobTitle,division:resolveEmployeeDivision(role,null),passwordHash:null},select:{id:true}});
      await tx.jobApplicant.update({where:{id,companyId:user.companyId,updatedAt:a.updatedAt},data:{metadata:{...meta,employeeId:created.id,onboardedBy:user.id}}});
      await tx.$executeRaw`DELETE FROM hiring_documents WHERE applicant_id=${id}`;
      return created;
    },{isolationLevel:"Serializable"});
    if(!employee)return badRequestResponse("An employee with this email or phone already exists. Check active and archived profiles.");
    return Response.json(employee);
  }catch{return Response.json({error:"Could not create the profile. Refresh and check for an existing employee."},{status:409})}
}
