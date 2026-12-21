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
  const [company, actors] = await Promise.all([
    prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } }),
    prisma.stormAiReview.groupBy({ by: ["userId"], where: { companyId } }),
  ]);
  const zone = resolveCompanyTimezone(company.timezone);
  const stamp = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  });
  const cutoff = reviewCutoff();
  const where = logWhere(companyId, filters, zone, cutoff);
  const [employees, count, rows] = await Promise.all([
    prisma.user.findMany({
      where: { companyId, id: { in: actors.map(a => a.userId) } },
      select: { id: true, name: true },
    }),
    prisma.stormAiReview.count({ where }),
    prisma.stormAiReview.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * size, take: size,
    }),
  ]);
  const names = new Map(employees.map(e => [e.id, e.name]));
  const name = (id: string) => names.get(id) || "Former employee · " + id;
  const link = (n: number) => path + "?" + new URLSearchParams({ ...filters, page: String(n) });
  return (
    <ContentArea className="mx-auto max-w-6xl">
      <PageHeader breadcrumb={["Settings", "Storm AI", "Action log"]} title="Action log"
        subtitle={"Business actions requested through Storm AI · " + zone} />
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
            <option value="">All actions</option><Options items={actionNames} />
          </select>
        </label>
        <label>Outcome
          <select className={field} name="status" defaultValue={filters.status}>
            <option value="">All outcomes</option><Options items={statuses} />
          </select>
        </label>
        <label>Requested from<input type="date" name="from" className={field} defaultValue={filters.from} /></label>
        <label>Through<input type="date" name="to" className={field} defaultValue={filters.to} /></label>
        <div className="col-span-full flex items-center gap-4">
          <button className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">Apply filters</button>
          <Link href={path} className="underline">Clear filters</Link>
          <span className="ml-auto">{count} {count === 1 ? "request" : "requests"}</span>
        </div>
      </form>
      <p className="my-4 text-sm text-muted-foreground">
        Accepted means Radar accepted the action. Check the inbox for delivery or call history for completed calls.
      </p>
      <div className="divide-y rounded-xl border bg-card">
        {!rows.length && <p className="p-6 text-center text-sm">No requests match this view.</p>}
        {rows.map(row => {
          const state = actionStatus(row.state, row.createdAt, cutoff);
          const action = actionNames[row.operation as keyof typeof actionNames] ?? row.operation;
          const label = statuses[state as keyof typeof statuses] ?? state;
          return (
            <details key={row.id} className="group p-4 text-sm">
              <summary className="cursor-pointer list-none">
                <span className="grid items-start gap-2 md:grid-cols-[1fr_1.4fr_1.2fr_auto]">
                  <span className="break-words font-medium">{name(row.userId)}
                    <span className="block text-xs font-normal text-muted-foreground">{row.role} · {row.source}</span>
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
                {Object.entries(row.payload as Record<string, unknown>).map(([key, value]) =>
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
        {page > 1 && <Link className="underline" href={link(page - 1)}>Newer requests</Link>}
        {page * size < count && <Link className="ml-auto underline" href={link(page + 1)}>Older requests</Link>}
      </nav>
    </ContentArea>
  );
}
