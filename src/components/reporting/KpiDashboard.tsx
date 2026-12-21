"use client";

import { useEffect, useState, Suspense } from "react";
import { canAccessInvoices } from "@/lib/invoices/permissions";
import { useSession } from "next-auth/react";
import dynamic from "next/dynamic";
const WeeklyCalendar = dynamic(() => import("@/components/schedule/ScheduleView").then(m => m.ScheduleView), {ssr:false});
import { GitBranch, Wrench, Headphones, UsersRound, TrendingUp } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { ReportDateRangeControl } from "@/components/reporting/ReportDateRangeControl";
import { StripePayoutsCard } from "@/components/reporting/StripePayoutsCard";
import { OfficeTodoList } from "@/components/home/OfficeTodoList";
import { ImportantUpdatesPanel } from "@/components/home/ImportantUpdatesPanel";
import { blobProxyUrl } from "@/lib/blob/urls";
import {
  ADMIN_HOME_KPI_PRESETS,
  PRESET_RANGE_LABELS,
  REPORTING_KPI_PRESETS,
  buildReportRangeQuery,
  type ReportPresetRange,
  type ReportRangeInput,
} from "@/lib/reporting/date-range";
import type {
  KpiCrewCard,
  KpiDashboardReport,
  KpiPersonCard,
} from "@/lib/reporting/kpi-dashboard";
import { cn } from "@/lib/utils";
import Link from "next/link";

type KpiDashboardProps = {
  /** Admin home uses "home"; reporting module uses "reporting" (default). */
  variant?: "home" | "reporting";
  defaultPreset?: ReportPresetRange;
  presets?: ReportPresetRange[];
  allowCustom?: boolean;
};

function getInitials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function PersonAvatar({
  name,
  photoUrl,
  color,
}: {
  name: string;
  photoUrl: string | null;
  color: string | null;
}) {
  return (
    <Avatar className="h-12 w-12 shrink-0">
      {photoUrl ? <AvatarImage src={blobProxyUrl(photoUrl)} alt={name} /> : null}
      <AvatarFallback
        className="text-sm font-medium text-white"
        style={{ backgroundColor: color ?? "#64748B" }}
      >
        {getInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}

function KpiCardGrid({ metrics }: { metrics: { label: string; value: string }[] }) {
  return (
    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
      {metrics.map((metric) => (
        <div key={metric.label}>
          <dt className="text-xs text-muted-foreground">{metric.label}</dt>
          <dd className="text-sm font-semibold">{metric.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function PersonKpiCard({ person }: { person: KpiPersonCard }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center gap-3">
          <PersonAvatar name={person.name} photoUrl={person.photoUrl} color={person.color} />
          <div className="min-w-0">
            <p className="truncate font-semibold">{person.name}</p>
            {person.certBadges && person.certBadges.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1">
                {person.certBadges.slice(0, 6).map((badge) =>
                  badge.badgeUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={`${person.id}-${badge.title}`}
                      src={badge.badgeUrl}
                      alt=""
                      title={badge.title}
                      className="h-5 w-5 rounded-full object-cover"
                    />
                  ) : null
                )}
              </div>
            ) : null}
          </div>
        </div>
        <KpiCardGrid metrics={person.metrics} />
      </CardContent>
    </Card>
  );
}

function CrewKpiCard({ crew }: { crew: KpiCrewCard }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center gap-3">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
            style={{ backgroundColor: crew.color }}
          >
            {crew.name
              .split(" ")
              .map((w) => w[0])
              .join("")
              .slice(0, 2)
              .toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="truncate font-semibold">{crew.name}</p>
          </div>
        </div>
        <KpiCardGrid metrics={crew.metrics} />
      </CardContent>
    </Card>
  );
}

function Section({
  title,
  icon: Icon,
  emptyMessage,
  children,
  hasItems,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  emptyMessage: string;
  children: React.ReactNode;
  hasItems: boolean;
}) {
  return (
    <section className="space-y-4">
      <div className="flex items-center gap-2">
        <Icon className="h-5 w-5 text-muted-foreground" />
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      {hasItems ? children : <p className="text-sm text-muted-foreground">{emptyMessage}</p>}
    </section>
  );
}

export function KpiDashboard({
  variant = "reporting",
  defaultPreset = variant === "home" ? "today" : "ytd",
  presets = variant === "home" ? ADMIN_HOME_KPI_PRESETS : REPORTING_KPI_PRESETS,
  allowCustom = true,
}: KpiDashboardProps) {
  const [rangeInput, setRangeInput] = useState<ReportRangeInput>({ preset: defaultPreset });
  const [data, setData] = useState<KpiDashboardReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    const query = buildReportRangeQuery(rangeInput);
    const url = `/api/reporting/kpi-dashboard?${query}${variant === "home" ? "&overview=1" : ""}`;
    fetch(url, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load");
        return res.json() as Promise<KpiDashboardReport>;
      })
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [rangeInput, variant]);

  const rangeLabel =
    data?.rangeLabel ??
    (rangeInput.preset === "custom"
      ? `${rangeInput.start} – ${rangeInput.end}`
      : PRESET_RANGE_LABELS[rangeInput.preset]);

  const isHome = variant === "home";
  const {data:session} = useSession();
  const key = session?.user?.id ? "radar.dashboard.week." + session.user.id : "";
  const [weekly,setWeekly] = useState(false);
  useEffect(() => {
    try { setWeekly(Boolean(key && localStorage.getItem(key) === "yes")); } catch { setWeekly(false); }
  },[key]);

  return (
    <ContentArea className="max-w-[1400px]">
      <PageHeader
        title={isHome ? "Dashboard" : "KPI Dashboard"}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isHome && canAccessInvoices(session?.user?.role ?? "") && <Button asChild variant="outline">
              <Link href="/customers/invoices?status=open">Open invoices</Link>
            </Button>}
            {isHome ? (
              <Button asChild>
                <Link href="/customers/pipeline">
                  <GitBranch className="h-4 w-4" />
                  Sales pipeline
                </Link>
              </Button>
            ) : null}
            <ReportDateRangeControl
              value={rangeInput}
              label={rangeLabel}
              onChange={setRangeInput}
              presets={presets}
              allowCustom={allowCustom}
            />
          </div>
        }
      />

      {isHome && key && <div className="mb-6">
        <details className="mb-3 text-sm"><summary className="cursor-pointer font-medium">Customize dashboard</summary>
          <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={weekly} onChange={e => {
            setWeekly(e.target.checked);
            try { localStorage.setItem(key,e.target.checked ? "yes":"no"); } catch { /* This session only. */ }
          }} /> Show weekly schedule on this device</label>
        </details>
        {weekly && <section aria-label="Weekly schedule" className="h-[65dvh] min-h-[420px] overflow-hidden rounded-xl border">
          <Suspense fallback={<p>Loading week…</p>}><WeeklyCalendar embedded /></Suspense>
        </section>}
      </div>}
      {isHome ? (
        <>
          <div className="mb-8">
            <StripePayoutsCard />
          </div>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <OfficeTodoList className="mb-0" />
            <ImportantUpdatesPanel className="mb-0" />
          </div>
        </>
      ) : null}

      {loading ? (
        <div className="h-40 rounded-lg border border-border bg-muted/50 motion-safe:animate-pulse" role="status" aria-label="Loading dashboard" />
      ) : error || !data ? (
        <p className="text-sm text-destructive">Failed to load KPI dashboard.</p>
      ) : (
        <div className="space-y-10">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-medium text-muted-foreground">
                Company overview
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className={cn("grid grid-cols-2 gap-4", isHome ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
                {(isHome
                  ? data.company.filter((metric) => ["Total revenue", "Paid invoice revenue", "Booking rate", "Service conversion rate", "Active maintenance plans"].includes(metric.label))
                  : data.company
                ).map((metric, index) => (
                  <div
                    key={metric.label}
                    className={cn(
                      index > 0 && "border-t border-border pt-4 lg:border-t-0 lg:pt-0",
                      index % (isHome ? 5 : 4) !== 0 && "lg:border-l lg:border-border lg:pl-4"
                    )}
                  >
                    <p className="text-xs text-muted-foreground">{metric.label}</p>
                    <p className="mt-1 text-xl font-semibold">{metric.value}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {isHome ? (
            <Link href="/reporting" className="inline-flex text-sm font-medium text-primary transition-colors hover:text-foreground hover:underline">
              View full report
            </Link>
          ) : (
            <>
          <Section
            title="Technicians"
            icon={Wrench}
            emptyMessage="No solo technicians found."
            hasItems={data.technicians.length > 0}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {data.technicians.map((tech) => (
                <PersonKpiCard key={tech.id} person={tech} />
              ))}
            </div>
          </Section>

          <Section
            title="CSRs"
            icon={Headphones}
            emptyMessage="No CSRs found."
            hasItems={data.csrs.length > 0}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {data.csrs.map((csr) => (
                <PersonKpiCard key={csr.id} person={csr} />
              ))}
            </div>
          </Section>

          <Section
            title="Crews"
            icon={UsersRound}
            emptyMessage="No crews configured."
            hasItems={data.crews.length > 0}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {data.crews.map((crew) => (
                <CrewKpiCard key={crew.id} crew={crew} />
              ))}
            </div>
          </Section>

          <Section
            title="Salespeople"
            icon={TrendingUp}
            emptyMessage='No salespeople found. Assign the Sales role in Settings → Employees.'
            hasItems={data.salespeople.length > 0}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {data.salespeople.map((person) => (
                <PersonKpiCard key={person.id} person={person} />
              ))}
            </div>
          </Section>
            </>
          )}
        </div>
      )}
    </ContentArea>
  );
}
