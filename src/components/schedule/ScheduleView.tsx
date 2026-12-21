"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import {
  addDays,
  addMonths,
  addWeeks,
  endOfMonth,
  endOfWeek,
  format,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
  subMonths,
  subWeeks,
} from "date-fns";
import { toast } from "sonner";
import { ScheduleFilterSidebar } from "./ScheduleFilterSidebar";
import { ScheduleToolbar } from "./ScheduleToolbar";
const TeamSchedulePanel = dynamic(() => import("./TeamSchedulePanel").then((mod) => mod.TeamSchedulePanel));
const ScheduleQuickAddDialog = dynamic(() => import("./ScheduleQuickAddDialog").then((mod) => mod.ScheduleQuickAddDialog));
import { WeekGrid, type ScheduleViewMode, type TechColumn } from "./WeekGrid";
import {
  DEFAULT_SCHEDULE_FILTERS,
  type ColorByMode,
  type ScheduleFilters,
  type ScheduleJobDTO,
} from "@/lib/schedule/types";
import type { ScheduleSlotClick } from "@/lib/schedule/quick-add";
import {
  SCHEDULE_COLUMN_EXCLUDED_ROLES,
  scheduleCrewColumnId,
} from "@/lib/schedule/columns";
import type { DivisionBookingWindows } from "@/lib/schedule/open-time-slots";
import type { TimeOffRequestDTO, WorkScheduleDayDTO } from "@/lib/schedule/time-off-types";
import { useInboxBadges } from "@/contexts/InboxBadgesProvider";
import { useSession } from "next-auth/react";
import { isFieldRole } from "@/lib/employees";
import { Button } from "@/components/ui/button";
import { useCompanyBrand } from "@/components/layout/CompanyBrandProvider";
import {
  instantToLocalWallDate,
  localWallDateToUtc,
} from "@/lib/datetime/zoned";

type FilterOptions = {
  serviceAreas: { id: string; name: string; color: string }[];
  employees: {
    id: string;
    name: string;
    color?: string | null;
    photoUrl?: string | null;
    role?: string;
    division?: "SERVICE" | "INSTALL" | "HOLIDAY_LIGHTS" | null;
  }[];
  crews: {
    id: string;
    name: string;
    color: string;
    photoUrl?: string | null;
    avatarName?: string | null;
    avatarColor?: string | null;
    foremanUserId?: string | null;
    division?: "SERVICE" | "INSTALL" | "HOLIDAY_LIGHTS" | null;
    members?: { userId?: string; user: { id: string } }[];
  }[];
  openTimeSlots?: {
    enabled: boolean;
    windows: DivisionBookingWindows;
    workSchedules: Record<string, WorkScheduleDayDTO[]>;
  };
  arrivalWindowHours?: number;
};

const TIME_OFF_LABELS: Record<string, string> = {
  TIME_OFF: "Time off",
  PTO: "PTO",
  SICK: "Sick",
  OTHER: "Other",
};

function scheduleViewFromParam(value: string | null): ScheduleViewMode {
  return value === "day" || value === "month" || value === "week" ? value : "week";
}

function scheduleDateFromParam(value: string | null) {
  if (!value) return new Date();
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function timeOffAsScheduleJob(
  request: TimeOffRequestDTO,
  options: Pick<FilterOptions, "employees" | "crews">
): ScheduleJobDTO {
  const employee = options.employees.find((item) => item.id === request.userId);
  const employeeCrew = options.crews.find((crew) =>
    (crew.members ?? []).some((member) => (member.userId ?? member.user.id) === request.userId)
  );
  const assignedUser = {
    id: request.userId,
    name: employee?.name ?? request.userName,
    color: employee?.color ?? null,
    photoUrl: employee?.photoUrl ?? null,
  };

  return {
    id: `time-off:${request.id}`,
    kind: "TIME_OFF",
    timeOffType: request.type as ScheduleJobDTO["timeOffType"],
    timeOffReason: request.reason,
    title: TIME_OFF_LABELS[request.type] ?? "Time off",
    startAt: request.startAt,
    endAt: request.endAt,
    division: employee?.division ?? "SERVICE",
    status: "TIME_OFF",
    tags: [],
    address: null,
    city: null,
    state: null,
    zip: null,
    customer: null,
    property: null,
    serviceArea: null,
    assignedUser,
    assignedUsers: [assignedUser],
    crew: employeeCrew
      ? { id: employeeCrew.id, name: employeeCrew.name, color: employeeCrew.color }
      : null,
    notes: [],
    subtotal: 0,
    total: 0,
  };
}

function displayJobInCompanyTimezone(job: ScheduleJobDTO, timeZone: string): ScheduleJobDTO {
  return {
    ...job,
    startAt: instantToLocalWallDate(job.startAt, timeZone).toISOString(),
    endAt: instantToLocalWallDate(job.endAt, timeZone).toISOString(),
  };
}

export function ScheduleView({
  embedded = false,
  initialDate,
  onSelectSlot,
}: {
  embedded?: boolean;
  initialDate?: string;
  onSelectSlot?: (slot: ScheduleSlotClick) => void;
} = {}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { brand } = useCompanyBrand();
  const companyTimezone = brand.timezone;
  const { data: session } = useSession();
  const fieldRole = isFieldRole(session?.user?.role ?? "");
  const inboxBadges = useInboxBadges();
  const timeOffPending = fieldRole ? 0 : inboxBadges?.timeOffPending ?? 0;
  const [restored, setRestored] = useState(false);
  const requestedDate = initialDate ?? (embedded ? null : searchParams.get("date"));
  const initialAnchor = requestedDate
    ? scheduleDateFromParam(requestedDate)
    : instantToLocalWallDate(new Date(), companyTimezone);
  const initialViewMode = initialDate ? "day" : embedded ? "week" : scheduleViewFromParam(searchParams.get("view"));
  const [viewMode, setViewMode] = useState<ScheduleViewMode>(initialViewMode);
  const [weekStart, setWeekStart] = useState(() => startOfWeek(initialAnchor, { weekStartsOn: 0 }));
  const [monthStart, setMonthStart] = useState(() => startOfMonth(initialAnchor));
  const [focusDay, setFocusDay] = useState(() => startOfDay(initialAnchor));
  const [jobs, setJobs] = useState<ScheduleJobDTO[]>([]);
  const [colorBy, setColorBy] = useState<ColorByMode>("technician");
  const [filters, setFilters] = useState<ScheduleFilters>(DEFAULT_SCHEDULE_FILTERS);
  const [filterOptions, setFilterOptions] = useState<FilterOptions>({
    serviceAreas: [],
    employees: [],
    crews: [],
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [panelMode, setPanelMode] = useState<"jobs" | "team">(
    searchParams.get("panel") === "team" ? "team" : "jobs"
  );
  const [showUnassigned, setShowUnassigned] = useState(!fieldRole);
  const [hiddenUserIds, setHiddenUserIds] = useState<string[]>([]);
  const [summary, setSummary] = useState({
    revenueFormatted: "$0.00",
    scheduledHoursFormatted: "0h",
  });
  const [loading, setLoading] = useState(true);
  const [quickAddSlot, setQuickAddSlot] = useState<ScheduleSlotClick | null>(null);
  const [pendingTimeChange, setPendingTimeChange] = useState<{
    job: ScheduleJobDTO;
    startAt: Date;
    endAt: Date;
  } | null>(null);
  const [timeChangeSaving, setTimeChangeSaving] = useState(false);

  useEffect(() => {
    if (!initialDate) return;
    const day = startOfDay(new Date(`${initialDate}T12:00`));
    if (Number.isNaN(day.getTime())) return;
    setFocusDay(day);
    setWeekStart(startOfWeek(day, { weekStartsOn: 0 }));
    setMonthStart(startOfMonth(day));
    setViewMode("day");
  }, [initialDate]);

  useEffect(() => {
    if (searchParams.get("panel") === "team" && !fieldRole) {
      setPanelMode("team");
    }
  }, [searchParams, fieldRole]);

  useEffect(() => {
    if (!fieldRole) return;
    setShowUnassigned(false);
    setPanelMode("jobs");
  }, [fieldRole]);

  const rangeEnd = useMemo(() => {
    if (viewMode === "day") {
      const end = new Date(focusDay);
      end.setHours(23, 59, 59, 999);
      return end;
    }
    if (viewMode === "month") {
      const end = endOfMonth(monthStart);
      end.setHours(23, 59, 59, 999);
      return end;
    }
    return endOfWeek(weekStart, { weekStartsOn: 0 });
  }, [weekStart, focusDay, monthStart, viewMode]);

  const rangeStart = useMemo(() => {
    if (viewMode === "day") return focusDay;
    if (viewMode === "month") return startOfMonth(monthStart);
    return weekStart;
  }, [viewMode, focusDay, monthStart, weekStart]);

  const scheduleReturnTo = useMemo(() => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", viewMode);
    params.set("date", format(rangeStart, "yyyy-MM-dd"));
    return `/schedule?${params.toString()}`;
  }, [rangeStart, searchParams, viewMode]);

  useEffect(() => {
    if (embedded) return;
    if (!restored) {
      setRestored(true);
      if (!requestedDate && !searchParams.has("view")) {
        try {
          const saved = new URLSearchParams(sessionStorage.getItem("radar.schedule") ?? "");
          if (saved.has("date")) {
            const anchor = scheduleDateFromParam(saved.get("date"));
            setWeekStart(startOfWeek(anchor, {weekStartsOn:0}));
            setFocusDay(startOfDay(anchor));
            setMonthStart(startOfMonth(anchor));
            setViewMode(scheduleViewFromParam(saved.get("view")));
          }
        } catch { /* Storage may be disabled. */ }
      }
      return;
    }
    try {
      sessionStorage.setItem("radar.schedule", new URLSearchParams({view:viewMode,date:format(rangeStart,"yyyy-MM-dd")}).toString());
    } catch { /* The URL still preserves the selected date. */ }
    const currentView = searchParams.get("view");
    const currentDate = searchParams.get("date");
    const nextDate = format(rangeStart, "yyyy-MM-dd");
    if (currentView === viewMode && currentDate === nextDate) return;
    router.replace(scheduleReturnTo, { scroll: false });
  }, [embedded, requestedDate, restored, rangeStart, router, scheduleReturnTo, searchParams, viewMode]);

  const periodLabel = useMemo(() => {
    if (viewMode === "day") return format(focusDay, "EEEE, MMMM d, yyyy");
    if (viewMode === "month") return format(monthStart, "MMMM yyyy");
    const end = new Date(weekStart);
    end.setDate(end.getDate() + 6);
    return `${format(weekStart, "MMMM d")}–${format(end, "d, yyyy")}`;
  }, [weekStart, focusDay, monthStart, viewMode]);

  const columnEmployees = useMemo(() => {
    const crewMemberIds = new Set(
      filterOptions.crews.flatMap((crew) =>
        (crew.members ?? []).map((m) => m.userId ?? m.user.id)
      )
    );
    return filterOptions.employees.filter(
      (employee) =>
        !SCHEDULE_COLUMN_EXCLUDED_ROLES.includes(
          (employee.role ?? "") as (typeof SCHEDULE_COLUMN_EXCLUDED_ROLES)[number]
        ) && !crewMemberIds.has(employee.id)
    );
  }, [filterOptions.employees, filterOptions.crews]);

  const techColumns = useMemo((): TechColumn[] => {
    const cols: TechColumn[] = [];
    if (showUnassigned) {
      cols.push({ id: "__unassigned__", name: "Unassigned", isUnassigned: true });
    }
    for (const crew of filterOptions.crews) {
      const columnId = scheduleCrewColumnId(crew.id);
      if (!hiddenUserIds.includes(columnId)) {
        cols.push({
          id: columnId,
          name: crew.name,
          color: crew.avatarColor ?? crew.color,
          photoUrl: crew.photoUrl,
          isCrew: true,
          scheduleUserId: crew.foremanUserId ?? null,
          division: crew.division ?? "INSTALL",
        });
      }
    }
    for (const employee of columnEmployees) {
      if (!hiddenUserIds.includes(employee.id)) {
        cols.push({
          id: employee.id,
          name: employee.name,
          color: employee.color,
          photoUrl: employee.photoUrl,
          scheduleUserId: employee.id,
          division: employee.division ?? "SERVICE",
          role: employee.role,
        });
      }
    }

    return cols;
  }, [columnEmployees, filterOptions.crews, hiddenUserIds, showUnassigned]);

  const visibleJobs = useMemo(() => {
    return jobs.filter((job) => {
      if (job.crew) {
        const columnId = scheduleCrewColumnId(job.crew.id);
        if (hiddenUserIds.includes(columnId)) return false;
        return true;
      }
      const assignedIds = job.assignedUsers?.map((employee) => employee.id) ??
        (job.assignedUser ? [job.assignedUser.id] : []);
      if (!showUnassigned && assignedIds.length === 0) return false;
      if (assignedIds.length && assignedIds.every((id) => hiddenUserIds.includes(id))) return false;
      return true;
    });
  }, [jobs, showUnassigned, hiddenUserIds]);

  const buildFilterQuery = useCallback(
    (base: URLSearchParams) => {
      filters.serviceAreaIds.forEach((id) => base.append("serviceAreaIds", id));
      filters.crewIds.forEach((id) => base.append("crewIds", id));
      filters.divisions.forEach((d) => base.append("divisions", d));
    },
    [filters]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const start = localWallDateToUtc(rangeStart, companyTimezone).toISOString();
      const end = localWallDateToUtc(
        new Date(rangeEnd.getTime() + 1),
        companyTimezone
      ).toISOString();

      const jobsParams = new URLSearchParams({ start, end });
      buildFilterQuery(jobsParams);

      const summaryParams = new URLSearchParams({ start, end });
      buildFilterQuery(summaryParams);

      const timeOffParams = new URLSearchParams({ start, end, status: "APPROVED" });

      const [jobsRes, summaryRes, filtersRes, timeOffRes] = await Promise.all([
        fetch(`/api/schedule/jobs?${jobsParams}`),
        fetch(`/api/schedule/summary?${summaryParams}`),
        fetch("/api/schedule/filters"),
        fetch(`/api/schedule/time-off?${timeOffParams}`),
      ]);

      const loadedJobs: ScheduleJobDTO[] = jobsRes.ok ? await jobsRes.json() : [];
      const loadedFilters: FilterOptions | null = filtersRes.ok ? await filtersRes.json() : null;
      const loadedTimeOff: { requests?: TimeOffRequestDTO[] } | null = timeOffRes.ok
        ? await timeOffRes.json()
        : null;

      setJobs([
        ...loadedJobs,
        ...(loadedTimeOff?.requests ?? []).map((request) =>
          timeOffAsScheduleJob(request, {
            employees: loadedFilters?.employees ?? [],
            crews: loadedFilters?.crews ?? [],
          })
        ),
      ].map((job) => displayJobInCompanyTimezone(job, companyTimezone)));
      if (summaryRes.ok) {
        const data = await summaryRes.json();
        setSummary({
          revenueFormatted: data.revenueFormatted,
          scheduledHoursFormatted: data.scheduledHoursFormatted,
        });
      }
      if (loadedFilters) {
        const data = loadedFilters;
        setFilterOptions({
          serviceAreas: data.serviceAreas,
          employees: data.employees,
          crews: data.crews,
          openTimeSlots: data.openTimeSlots,
          arrivalWindowHours: data.arrivalWindowHours,
        });
      }
    } catch {
      toast.error("Failed to load schedule");
    } finally {
      setLoading(false);
    }
  }, [rangeStart, rangeEnd, buildFilterQuery, companyTimezone]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function goToToday() {
    const today = startOfDay(instantToLocalWallDate(new Date(), companyTimezone));
    setFocusDay(today);
    setWeekStart(startOfWeek(today, { weekStartsOn: 0 }));
    setMonthStart(startOfMonth(today));
  }

  function goPrev() {
    if (viewMode === "day") setFocusDay((d) => subDays(d, 1));
    else if (viewMode === "month") setMonthStart((d) => subMonths(d, 1));
    else setWeekStart((d) => subWeeks(d, 1));
  }

  function goNext() {
    if (viewMode === "day") setFocusDay((d) => addDays(d, 1));
    else if (viewMode === "month") setMonthStart((d) => addMonths(d, 1));
    else setWeekStart((d) => addWeeks(d, 1));
  }

  async function updateJobTime(jobId: string, startAt: Date, endAt: Date, notifyCustomer: boolean) {
    const previousJob = jobs.find((job) => job.id === jobId);
    if (!previousJob) return false;

    setJobs((current) =>
      current.map((job) =>
        job.id === jobId
          ? { ...job, startAt: startAt.toISOString(), endAt: endAt.toISOString() }
          : job
      )
    );

    try {
      const savedStartAt = localWallDateToUtc(startAt, companyTimezone);
      const savedEndAt = localWallDateToUtc(endAt, companyTimezone);
      const response = await fetch(`/api/schedule/jobs/${jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startAt: savedStartAt.toISOString(),
          endAt: savedEndAt.toISOString(),
          notifyCustomer,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setJobs((current) =>
          current.map((job) => (job.id === jobId ? previousJob : job))
        );
        toast.error(data.error ?? "Failed to update the arrival window");
        return false;
      }
      setJobs((current) =>
        current.map((job) =>
          job.id === jobId ? displayJobInCompanyTimezone(data, companyTimezone) : job
        )
      );
      if (data.warning) toast.warning(data.warning);
      toast.success("Arrival window updated");
      return true;
    } catch {
      setJobs((current) => current.map((job) => (job.id === jobId ? previousJob : job)));
      toast.error("Failed to update the arrival window");
      return false;
    }
  }

  async function confirmTimeChange(notifyCustomer: boolean) {
    if (!pendingTimeChange) return;
    setTimeChangeSaving(true);
    try {
      const updated = await updateJobTime(
        pendingTimeChange.job.id,
        pendingTimeChange.startAt,
        pendingTimeChange.endAt,
        notifyCustomer
      );
      if (updated) setPendingTimeChange(null);
    } finally {
      setTimeChangeSaving(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden">
      <ScheduleToolbar
        weekLabel={periodLabel}
        weeklyRevenue={summary.revenueFormatted}
        weeklyScheduledHours={summary.scheduledHoursFormatted}
        colorBy={colorBy}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        pendingTimeOffCount={panelMode === "jobs" ? timeOffPending : 0}
        onPrevWeek={goPrev}
        onNextWeek={goNext}
        onToday={goToToday}
        viewMode={viewMode}
        onViewModeChange={(mode) => {
          const anchor = rangeStart;
          setViewMode(mode);
          if (mode === "day") setFocusDay(startOfDay(anchor));
          if (mode === "month") setMonthStart(startOfMonth(anchor));
          if (mode === "week") setWeekStart(startOfWeek(anchor, { weekStartsOn: 0 }));
        }}
        onColorByChange={setColorBy}
        canExport={!fieldRole && !embedded}
        exportStart={rangeStart}
        exportEnd={rangeEnd}
      />

      {panelMode === "jobs" && timeOffPending > 0 && !fieldRole && !embedded ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-950">
          <p>
            <span className="font-semibold">
              {timeOffPending} time-off {timeOffPending === 1 ? "request" : "requests"}
            </span>{" "}
            waiting for approval.
          </p>
          <button
            type="button"
            className="font-medium text-amber-900 underline underline-offset-2 hover:text-amber-950"
            onClick={() => setPanelMode("team")}
          >
            Review requests
          </button>
        </div>
      ) : null}

      <div className="relative flex min-h-0 w-full flex-1 overflow-hidden">
        {sidebarOpen ? (
          <button
            type="button"
            className="fixed inset-0 z-40 bg-black/40 lg:hidden"
            aria-label="Close schedule filters"
            onClick={() => setSidebarOpen(false)}
          />
        ) : null}

        <ScheduleFilterSidebar
          open={sidebarOpen && panelMode === "jobs"}
          onClose={() => setSidebarOpen(false)}
          weekStart={
            viewMode === "month"
              ? startOfWeek(monthStart, { weekStartsOn: 0 })
              : viewMode === "day"
                ? startOfWeek(focusDay, { weekStartsOn: 0 })
                : weekStart
          }
          onWeekChange={(nextWeekStart) => {
            setWeekStart(nextWeekStart);
            setFocusDay(nextWeekStart);
            setViewMode("week");
          }}
          filters={filters}
          onFiltersChange={setFilters}
          options={{
            ...filterOptions,
            employees: columnEmployees,
          }}
          showUnassigned={showUnassigned}
          onShowUnassignedChange={setShowUnassigned}
          hiddenUserIds={hiddenUserIds}
          onHiddenUserIdsChange={setHiddenUserIds}
          onOpenTeamSchedule={fieldRole ? undefined : () => setPanelMode("team")}
          pendingTimeOffCount={timeOffPending}
          hideTeamSchedule={fieldRole}
          hideUnassigned={fieldRole}
        />

        {panelMode === "team" ? (
          <TeamSchedulePanel
            weekStart={
              viewMode === "month"
                ? startOfWeek(monthStart, { weekStartsOn: 0 })
                : viewMode === "day"
                  ? startOfWeek(focusDay, { weekStartsOn: 0 })
                  : weekStart
            }
            onWeekChange={(nextWeekStart) => {
              setWeekStart(nextWeekStart);
              setFocusDay(nextWeekStart);
              setViewMode("week");
            }}
            employees={filterOptions.employees}
            onClose={() => setPanelMode("jobs")}
          />
        ) : loading ? (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            Loading schedule...
          </div>
        ) : (
          <WeekGrid
            jobs={visibleJobs}
            weekStart={viewMode === "day" ? focusDay : weekStart}
            monthStart={monthStart}
            colorBy={colorBy}
            dayCount={viewMode === "day" ? 1 : 7}
            viewMode={viewMode}
            columns={techColumns}
            showUnassigned={showUnassigned}
            openTimeSlotsEnabled={filterOptions.openTimeSlots?.enabled ?? true}
            divisionBookingWindows={filterOptions.openTimeSlots?.windows ?? null}
            workSchedules={filterOptions.openTimeSlots?.workSchedules}
            arrivalWindowHours={filterOptions.arrivalWindowHours}
            returnTo={scheduleReturnTo}
            onDayClick={(day) => {
              setFocusDay(startOfDay(day));
              setViewMode("day");
            }}
            onSlotClick={(slot) => {
              if (onSelectSlot) {
                onSelectSlot(slot);
                return;
              }
              setQuickAddSlot(slot);
            }}
            onJobTimeChange={
              !fieldRole && !onSelectSlot
                ? (jobId, startAt, endAt) => {
                    const job = jobs.find((item) => item.id === jobId);
                    if (job) setPendingTimeChange({ job, startAt, endAt });
                  }
                : undefined
            }
          />
        )}
      </div>

      {onSelectSlot || quickAddSlot === null ? null : (
      <ScheduleQuickAddDialog
        open={quickAddSlot !== null}
        slot={quickAddSlot}
        serviceAreas={filterOptions.serviceAreas}
        employees={filterOptions.employees}
        crews={filterOptions.crews}
        workSchedules={filterOptions.openTimeSlots?.workSchedules}
        companyTimezone={companyTimezone}
        onClose={() => setQuickAddSlot(null)}
        onCreated={() => {
          void loadData();
        }}
      />
      )}
      {pendingTimeChange ? (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            aria-label="Cancel reschedule"
            onClick={() => !timeChangeSaving && setPendingTimeChange(null)}
          />
          <div className="relative z-10 w-full max-w-md rounded-lg border bg-background p-5 shadow-xl">
            <h2 className="font-semibold">Update arrival window?</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {pendingTimeChange.job.customer?.name ?? pendingTimeChange.job.title} ·{" "}
              {format(pendingTimeChange.startAt, "EEE, MMM d, h:mm a")}–
              {format(pendingTimeChange.endAt, "h:mm a")}
            </p>
            <p className="mt-3 text-sm">Choose whether the customer should be notified about this change.</p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={timeChangeSaving}
                onClick={() => setPendingTimeChange(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={timeChangeSaving}
                onClick={() => void confirmTimeChange(false)}
              >
                Update only
              </Button>
              <Button
                type="button"
                disabled={timeChangeSaving}
                onClick={() => void confirmTimeChange(true)}
              >
                {timeChangeSaving ? "Updating…" : "Update & notify"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
