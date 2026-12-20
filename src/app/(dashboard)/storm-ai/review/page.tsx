import { notFound } from "next/navigation";
import { stormAiEnabled } from "@/lib/storm-ai/server-access";
import { requireSessionUser } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { owner, pending } from "@/lib/storm-ai/reviews";
import { allowedOperation, operations } from "@/lib/storm-ai/operations";
import { Decision, Memory } from "./controls";
import Link from "next/link";

function Details({data}:{data:unknown}) {
  if (typeof data!=="object" || !data) return <span className="whitespace-pre-wrap break-words">{String(data ?? "None")}</span>;
  return <dl className="space-y-1">{Object.entries(data).map(([key,value])=>(
    <div key={key} className="grid grid-cols-[minmax(6rem,30%)_1fr] gap-3">
      <dt className="text-muted-foreground capitalize">{key.replace(/([A-Z])/g," $1")}</dt>
      <dd className="min-w-0"><Details data={value}/></dd>
    </div>
  ))}</dl>;
}
export default async function ReviewPage({searchParams}:{searchParams:Promise<{id?:string}>}) {
  const user = await requireSessionUser();
  if (!(await stormAiEnabled(user)) || user.trueRole) notFound();
  const {id} = await searchParams;
  const [rows,memory] = await Promise.all([
    prisma.stormAiReview.findMany({where:{...pending(user),...(id?{id}: {})},orderBy:{createdAt:"desc"},take:30}),
    prisma.stormAiMemory.findUnique({where:{companyId_userId_role:owner(user)}})
  ]);
  return <main className="overflow-auto p-5"><div className="mx-auto max-w-3xl space-y-5 text-sm">
    <Link className="underline" href="/storm-ai">Back to Storm AI</Link>
    <h1 className="text-2xl font-semibold">Review requests</h1>
    <p>Only confirm actions you requested. Reviews expire after 15 minutes. Times ending in Z are UTC.</p>
    {!rows.length && <p>No matching pending requests.</p>}
    {rows.map(row=>allowedOperation(user.role,row.operation) && <section key={row.id} className="rounded-xl border p-5 space-y-4">
      <p className="text-muted-foreground">{row.source} · {row.createdAt.toISOString()}</p>
      <h2 className="text-lg font-semibold">{operations[row.operation].label}</h2>
      <Details data={row.snapshot}/>
      <div className="rounded-lg bg-muted p-3"><h3 className="font-semibold mb-2">Requested action</h3><Details data={row.payload}/></div>
      <p className="text-muted-foreground">Confirming also authorizes normal Radar notifications and follow-ups for this action.</p>
      <Decision id={row.id}/>
    </section>)}
    {id && <Link className="block underline" href="/storm-ai/review">View all pending requests</Link>}
    <Memory initial={memory?.text ?? ""}/>
  </div></main>;
}
