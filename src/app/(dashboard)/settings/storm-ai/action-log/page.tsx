import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { getSessionUser } from "@/lib/api-auth";
import { resolveCompanyTimezone } from "@/lib/datetime/zoned";
import { prisma } from "@/lib/prisma";
import { canWriteCompanySettings } from "@/lib/settings/access";
import { actionNames, actionStatus, actionTarget, logWhere, statuses } from "@/lib/storm-ai/action-log";
import { reviewCutoff } from "@/lib/storm-ai/reviews";

const path = "/settings/storm-ai/action-log";
const size = 25;
const field = "mt-1 block h-10 w-full rounded-md border bg-background px-2 text-sm text-foreground";
const date = z.iso.date().catch("");
const query = z.object({
  employee: z.string().max(100).catch(""),
  action: z.string().max(60).catch(""),
  status: z.string().max(30).catch(""),
  from: date, to: date,
  page: z.coerce.number().int().min(1).max(100000).catch(1),
});

function Options({ items }: { items: Record<string, string> }) {
  return Object.entries(items).map(([key, label]) => <option key={key} value={key}>{label}</option>);
}

export default async function ActionLog({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user || !canWriteCompanySettings(user.role)) notFound();
  const { companyId } = user;
  const { page, ...filters } = query.parse(await searchParams);
  const [company, aiActors, staffActors, actions] = await Promise.all([
    prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } }),
    prisma.stormAiReview.groupBy({ by: ["userId"], where: { companyId } }),
    prisma.staffAuditLog.groupBy({by:["actorId"],where:{companyId}}),
    prisma.staffAuditLog.groupBy({by:["action"],where:{companyId}}),
  ]);
  const actors = [...new Set([...aiActors.map(r=>r.userId), ...staffActors.map(r=>r.actorId)])].map(userId=>({userId}));
  const zone = resolveCompanyTimezone(company.timezone);
  const stamp = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  });
  const cutoff = reviewCutoff();
  const where = logWhere(companyId, filters, zone, cutoff);
  const staffOnly = filters.action.startsWith("staff:") || filters.status === "recorded";
  const aiOnly = Boolean((filters.action && !filters.action.startsWith("staff:")) || (filters.status && filters.status !== "recorded"));
  const staffWhere = { companyId, actorId: filters.employee || undefined, createdAt: where.createdAt as {gte?:Date;lt?:Date},
    action: filters.action.startsWith("staff:") ? filters.action.slice(6) : undefined };
  const pick = { select: {id:true,createdAt:true}, take: page * size, orderBy: [{createdAt:"desc" as const},{id:"desc" as const}] };
  const [employees, aiCount, staffCount, aiIds, staffIds] = await Promise.all([
    prisma.user.findMany({ where: {companyId,id:{in:actors.map(a=>a.userId)}},select:{id:true,name:true} }),
    staffOnly ? 0 : prisma.stormAiReview.count({where}),
    aiOnly ? 0 : prisma.staffAuditLog.count({where:staffWhere}),
    staffOnly ? [] : prisma.stormAiReview.findMany({where,...pick}),
    aiOnly ? [] : prisma.staffAuditLog.findMany({where:staffWhere,...pick}),
  ]);
  const count = aiCount + staffCount;
  const ids = [...aiIds,...staffIds].sort((a,b)=>+b.createdAt - +a.createdAt || b.id.localeCompare(a.id))
    .slice((page-1)*size).map(r=>r.id);
  const [ai,staff] = await Promise.all([
    prisma.stormAiReview.findMany({where:{...where,id:{in:staffOnly ? [] : ids}}}),
    prisma.staffAuditLog.findMany({where:{...staffWhere,id:{in:aiOnly ? [] : ids}}}),
  ]);
  const rows = [...ai,...staff].sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));
  const names = new Map(employees.map(e => [e.id, e.name]));
  const name = (id: string) => names.get(id) || "Former employee · " + id;
  const link = (n: number) => path + "?" + new URLSearchParams({ ...filters, page: String(n) });
  return (
    <ContentArea className="mx-auto max-w-6xl">
      <PageHeader breadcrumb={["Settings", "Staff activity"]} title="Staff activity"
        subtitle={"Staff changes and Storm AI requests · " + zone} />
      <form key={JSON.stringify(filters)} action={path} className="grid gap-3 rounded-xl border bg-card p-4 text-xs font-medium text-muted-foreground sm:grid-cols-2 xl:grid-cols-5">
        <label>Employee
          <select className={field} name="employee" defaultValue={filters.employee}>
            <option value="">All employees</option>
            {actors.sort((a,b) => name(a.userId).localeCompare(name(b.userId))).map(a =>
              <option key={a.userId} value={a.userId}>{name(a.userId)}</option>)}
          </select>
        </label>
        <label>Action
          <select className={field} name="action" defaultValue={filters.action}>
            <option value="">All actions</option><optgroup label="Staff">{actions.map(({action})=><option key={action} value={"staff:"+action}>{action.replaceAll("_"," ")}</option>)}</optgroup><optgroup label="Storm AI"><Options items={actionNames} /></optgroup>
          </select>
        </label>
        <label>Outcome
          <select className={field} name="status" defaultValue={filters.status}>
            <option value="">All outcomes</option><option value="recorded">Staff action recorded</option><Options items={statuses} />
          </select>
        </label>
        <label>Requested from<input type="date" name="from" className={field} defaultValue={filters.from} /></label>
        <label>Through<input type="date" name="to" className={field} defaultValue={filters.to} /></label>
        <div className="col-span-full flex items-center gap-4">
          <button className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">Apply filters</button>
          <Link href={path} className="underline">Clear filters</Link>
          <span className="ml-auto">{count} {count === 1 ? "entry" : "entries"}</span>
        </div>
      </form>
      <p className="my-4 text-sm text-muted-foreground">
        Accepted means Radar accepted the action. Check the inbox for delivery or call history for completed calls.
      </p>
      <div className="divide-y rounded-xl border bg-card">
        {!rows.length && <p className="p-6 text-center text-sm">No activities match this view.</p>}
        {rows.map(row => {
          if ("actorId" in row) {
            const changes = (value:unknown) => Object.entries((value && typeof value==="object" ? value : {}) as Record<string,unknown>)
              .filter(([field,v]) => ["title","status","startAt","endAt","assignedUserId","crewId","refundAmount","total","reason","channel"].includes(field) && v != null)
              .map(([field,v]) => <p key={field} className="break-words">{field} · {["startAt","endAt"].includes(field) && Number.isFinite(Date.parse(String(v))) ? stamp.format(new Date(String(v))) : String(v)}</p>);
            return <details key={row.id} className="group p-4 text-sm">
              <summary className="cursor-pointer"><strong>{name(row.actorId)}</strong> · {row.action.replaceAll("_"," ").toLowerCase()} · {row.entityType} {row.field} · {stamp.format(row.createdAt)}</summary>
              <div className="mt-3 rounded-lg bg-muted/50 p-3">
                {row.visitId ? <Link className="underline" href={"/visits/"+row.visitId}>View visit</Link> : row.customerId ? <Link className="underline" href={"/customers/"+row.customerId}>View customer</Link> : null}
                <p>{row.entityType} ID {row.entityId}</p>
                <div className="mt-2 grid gap-3 md:grid-cols-2">{[row.before,row.after].map((value,i)=>changes(value).length ? <div key={i}><strong>{i ? "After" : "Before"}</strong>{changes(value)}</div> : null)}</div>
              </div></details>;
          }
          const state = actionStatus(row.state, row.createdAt, cutoff);
          const action = actionNames[row.operation as keyof typeof actionNames] ?? row.operation;
          const label = statuses[state as keyof typeof statuses] ?? state;
          return (
            <details key={row.id} className="group p-4 text-sm">
              <summary className="cursor-pointer list-none">
                <span className="grid items-start gap-2 md:grid-cols-[1fr_1.4fr_1.2fr_auto]">
                  <span className="break-words font-medium">{name(row.userId)}
                    <span className="block text-xs font-normal text-muted-foreground">{row.role} · with Storm AI · {row.source}</span>
                  </span>
                  <span className="min-w-0 font-semibold">{action}
                    <span className="block truncate font-normal text-muted-foreground">{actionTarget(row.snapshot, row.payload)}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Requested {stamp.format(row.createdAt)}
                    {row.decidedAt && <span className="mt-1 block">
                      {state === "rejected" ? "Rejected" : "Confirmed"} {stamp.format(row.decidedAt)}
                    </span>}
                  </span>
                  <span className="flex items-center gap-2 md:min-w-44 md:justify-end">
                    <span className={"rounded-full border px-2 py-1 text-xs font-medium " +
                      (state === "accepted" ? "bg-emerald-500/10" : state === "check_result" ? "bg-amber-500/15" : "bg-muted")}>
                      {label}
                    </span>
                    <span aria-hidden className="group-open:rotate-90">›</span>
                  </span>
                </span>
              </summary>
              <dl className="mt-4 grid gap-2 rounded-lg bg-muted/50 p-4">
                {Object.entries(row.payload as Record<string, unknown>)
                  .filter(([key]) => row.operation !== "create_employee" || user.role === "ADMIN" ||
                    ["firstName","lastName","role","division","title"].includes(key))
                  .map(([key, value]) =>
                  <div key={key} className="grid gap-1 sm:grid-cols-[10rem_1fr]">
                    <dt className="capitalize text-muted-foreground">{key.replace(/([A-Z])/g, " $1")}</dt>
                    <dd className="min-w-0 whitespace-pre-wrap break-words">{String(value)}</dd>
                  </div>)}
              </dl>
              <p className="mt-2 break-all text-xs text-muted-foreground">Request ID {row.id} · Employee ID {row.userId}</p>
            </details>
          );
        })}
      </div>
      <nav aria-label="Action log pages" className="my-4 flex gap-4 text-sm">
        {page > 1 && <Link className="underline" href={link(page - 1)}>Newer entries</Link>}
        {page * size < count && <Link className="ml-auto underline" href={link(page + 1)}>Older entries</Link>}
      </nav>
    </ContentArea>
  );
}
