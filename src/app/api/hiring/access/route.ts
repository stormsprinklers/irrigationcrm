import {requireSessionUser,unauthorizedResponse} from "@/lib/api-auth";
import {hiringScope} from "@/lib/hiring/access";
export async function GET(){
  try {return Response.json({allowed:!!await hiringScope(await requireSessionUser())})}
  catch {return unauthorizedResponse()}
}
