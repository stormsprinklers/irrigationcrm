import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { getSessionUser } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { stormAiEnabled } from "@/lib/storm-ai/server-access";
import { allowedOperation } from "@/lib/storm-ai/operations";
import { owner, pending, reviewDetails } from "@/lib/storm-ai/reviews";
import { dispatch } from "@/lib/storm-ai/dispatch";

const decision = z.discriminatedUnion("action", [
  z.strictObject({action:z.literal("memory"),text:z.string().trim().max(2000)}),
  z.strictObject({action:z.enum(["confirm","reject"]),id:z.string().min(1).max(100)})
]);
const error = (message:string,status=409) => Response.json({error:message},{status});
export async function POST(req:Request) {
  if (req.headers.has("authorization") || req.headers.get("origin") !== new URL(req.url).origin ||
      req.headers.get("sec-fetch-site") !== "same-origin" || req.headers.get("content-type") !== "application/json")
    return error("Radar browser session required",403);
  const user = await getSessionUser(req);
  if (!user || !(await stormAiEnabled(user)) || user.trueRole) return error("Forbidden",403);
  const parsed = decision.safeParse(await req.json().catch(()=>null));
  if (!parsed.success) return error("Invalid request",400);
  const input = parsed.data;
  if (input.action==="memory") {
    const key = owner(user);
    if (!input.text) await prisma.stormAiMemory.deleteMany({where:key});
    else await prisma.stormAiMemory.upsert({where:{companyId_userId_role:key},
      create:{...key,text:input.text},update:{text:input.text}});
    return Response.json({ok:true});
  }
  const where = {...pending(user),id:input.id};
  const review = await prisma.stormAiReview.findFirst({where});
  if (!review || !allowedOperation(user.role,review.operation)) return error("Unavailable or expired");
  const confirm = input.action==="confirm";
  const details = confirm ? await reviewDetails(user,review.operation,review.payload).catch(()=>null) : null;
  if (confirm && (!details || !isDeepStrictEqual(details.snapshot,review.snapshot)))
    return error("Records changed or unavailable. Request a fresh review.");
  const claimed = await prisma.stormAiReview.updateMany({
    where:{...where,...pending(user)}, data:{state:confirm?"processing":"rejected",decidedAt:new Date()}
  });
  if (claimed.count !== 1) return error("Already handled or expired");
  if (!details) return Response.json({ok:true});
  const update = (state:string) => prisma.stormAiReview.update({where:{id:review.id},data:{state}});
  try {
    const employeeCreation = review.operation === "create_employee";
    const response = await dispatch(review.operation,details.payload,
      details.snapshot.customer as {phone?:string;email?:string},review.id,details.snapshot.employee as {name:string} | undefined);
    const result = await response.json();
    if (!response.ok || result?.error || result?.ok===false || result?.success===false) {
      await update("check_result");
      return error(typeof result?.error==="string"?result.error:"Check the record before retrying.");
    }
    if (employeeCreation) {
      await update(result.setupEmailSent ? "accepted" : "setup_email_failed");
      const email = result.setupEmailSent ? "Setup email sent." : "Setup email failed. Resend it from Employees without creating another account.";
      const sync = result.lmsSyncStatus === "error" ? " Learning sync failed." : "";
      return Response.json({ok:true, id:result.id, warning:"Account created. " + email + sync});
    }
    await update(review.operation==="call_customer"?"dial_requested":"accepted");
    return Response.json({ok:true,dial:result?.dial,warning:result?.warning,id:result?.id});
  } catch {
    await update("check_result");
    return error("Outcome uncertain. Check Radar before retrying.",502);
  }
}
