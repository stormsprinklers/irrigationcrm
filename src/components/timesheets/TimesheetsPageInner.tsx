"use client";

import { hoursByEmployee } from "@/lib/timesheets/hours-by-employee";
import { useCallback, useEffect, useState } from "react";
import { addDays, endOfDay, format, parseISO, startOfDay, startOfWeek, subWeeks } from "date-fns";
import Link from "next/link";
import { Pencil, Plus } from "lucide-react";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import {
  TimesheetEditDialog,
  type TimesheetEntry,
} from "@/components/timesheets/TimesheetEditDialog";

type PaySummary = {
  userId: string;
  userName: string;
  payType: string | null;
  clockedHours: number;
  regularHours?: number;
  overtimeHours?: number;
  hourlyPay: number;
  commissionPay: number;
  projectedPayout: number;
};

function formatTime(iso: string) {
  return format(new Date(iso), "h:mm a");
}

function formatDate(iso: string) {
  return format(new Date(iso), "MMM d, yyyy");
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

function HoursGrid({ entries }: { entries: TimesheetEntry[] }) {
  const {days, totals, columns} = hoursByEmployee(entries);
  return <div className="mb-4 overflow-x-auto rounded-lg border bg-background">
    <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
      <caption className="p-3 text-left font-semibold">Hours by employee{entries.some(e=>e.inProgress) && <span className="ml-2 text-xs font-normal">Includes shifts in progress</span>}</caption>
      <thead className="bg-muted"><tr><th className="sticky left-0 bg-muted p-3 text-left">Date</th>
        {columns.map(([id,name]) => <th className="px-4" key={id}>{name}</th>)}</tr></thead>
      <tbody>{[...days].sort(([a],[b]) => a.localeCompare(b)).map(([day,hours]) =>
        <tr className="border-t" key={day}><th scope="row" className="sticky left-0 bg-background p-3 text-left font-normal">{format(parseISO(day),"EEE, MMM d, yyyy")}</th>
          {columns.map(([id]) => <td className="px-4" key={id}>{hours.get(id)?.toFixed(2) ?? "—"}</td>)}</tr>)}</tbody>
      <tfoot className="border-t bg-muted font-semibold"><tr><th className="sticky left-0 bg-muted p-3 text-left">Total hours</th>
        {columns.map(([id]) => <td className="px-4" key={id}>{totals.get(id)?.toFixed(2)}</td>)}</tr></tfoot>
    </table>
  </div>;
}

export function TimesheetsPageInner() {
  const weekStart = startOfWeek(new Date(), { weekStartsOn: 0 });
  const [from, setFrom] = useState(format(weekStart, "yyyy-MM-dd"));
  const [to, setTo] = useState(format(new Date(), "yyyy-MM-dd"));
  const [userId, setUserId] = useState("");
  const [entries, setEntries] = useState<TimesheetEntry[]>([]);
  const [employees, setEmployees] = useState<{ id: string; name: string }[]>([]);
  const [canViewAll, setCanViewAll] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [canViewPayPreview, setCanViewPayPreview] = useState(false);
  const [paySummaries, setPaySummaries] = useState<PaySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [entryDialog, setEntryDialog] = useState<{ entry: TimesheetEntry | null } | null>(null);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        from: startOfDay(from ? parseISO(from) : new Date()).toISOString(),
        to: endOfDay(to ? parseISO(to) : new Date()).toISOString(),
      });
      if (userId) params.set("userId", userId);
      const res = await fetch(`/api/timesheets?${params}`);
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Failed to load timesheets");
        return;
      }
      setEntries(data.entries ?? []);
      setCanViewAll(Boolean(data.canViewAll));
      setCanEdit(Boolean(data.canEdit));
      setCanViewPayPreview(Boolean(data.canViewPayPreview));
      setEmployees(data.employees ?? []);
    } catch {
      toast.error("Failed to load timesheets");
    } finally {
      setLoading(false);
    }
  }, [from, to, userId]);

  const loadPayPreview = useCallback(async () => {
    if (!canViewPayPreview) return;
    try {
      const res = await fetch("/api/timesheets/pay-preview");
      const data = await res.json();
      if (res.ok) {
        setPaySummaries(data.summaries ?? []);
      }
    } catch {
      /* optional section */
    }
  }, [canViewPayPreview]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  useEffect(() => {
    if (canViewPayPreview) loadPayPreview();
  }, [canViewPayPreview, loadPayPreview]);

  function setLastWeek() {
    const start = subWeeks(startOfWeek(new Date(), { weekStartsOn: 0 }), 1);
    setFrom(format(start, "yyyy-MM-dd"));
    setTo(format(addDays(start, 6), "yyyy-MM-dd"));
  }

  function handleEntrySaved(savedEntry: TimesheetEntry) {
    const wasAdded = entryDialog?.entry === null;
    setEntryDialog(null);
    if (canViewPayPreview) void loadPayPreview();

    if (wasAdded) {
      const shiftDate = format(new Date(savedEntry.clockInAt), "yyyy-MM-dd");
      const today = format(new Date(), "yyyy-MM-dd");
      const outsideDateRange = shiftDate < (from || today) || shiftDate > (to || today);
      const outsideEmployeeFilter = Boolean(userId && savedEntry.userId !== userId);
      if (outsideDateRange) {
        setFrom(shiftDate);
        setTo(shiftDate);
      }
      if (outsideEmployeeFilter) setUserId(savedEntry.userId);
      if (outsideDateRange || outsideEmployeeFilter) return;
    }
    void loadEntries();
  }

  return (
    <ContentArea className="max-w-5xl">
      <PageHeader
        breadcrumb={["Timesheets"]}
        title="Timesheets"
        subtitle="Review employee clock-in and clock-out records"
        actions={canEdit ? (
          <Button type="button" onClick={() => setEntryDialog({ entry: null })}>
            <Plus className="h-4 w-4" />
            Add entry
          </Button>
        ) : null}
      />

      <div className="mb-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="mb-1 block text-sm font-medium">From</label>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">To</label>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        {canViewAll ? (
          <div>
            <label className="mb-1 block text-sm font-medium">Employee</label>
            <select
              className="h-10 rounded-md border border-border px-3 text-sm"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
            >
              <option value="">All employees</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <Button type="button" variant="outline" onClick={setLastWeek}>
          Last week
        </Button>
        <Button type="button" onClick={loadEntries}>
          Apply
        </Button>
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No timesheet entries in this range.</p>
      ) : (
        <><HoursGrid entries={entries} />
        <details><summary className="mb-3 cursor-pointer text-sm font-medium">Individual shifts and clock times</summary>
                <div className="overflow-hidden rounded-lg border border-border bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                {canViewAll ? <TableHead>Employee</TableHead> : null}
                <TableHead>Date</TableHead>
                <TableHead>Clock in</TableHead>
                <TableHead>Clock out</TableHead>
                <TableHead>Duration</TableHead>
                {canEdit ? <TableHead className="text-right">Actions</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.id}>
                  {canViewAll ? <TableCell>{entry.userName}</TableCell> : null}
                  <TableCell>{formatDate(entry.clockInAt)}</TableCell>
                  <TableCell>{formatTime(entry.clockInAt)}</TableCell>
                  <TableCell>
                    {entry.inProgress ? (
                      <Badge variant="secondary">In progress</Badge>
                    ) : entry.clockOutAt ? (
                      formatTime(entry.clockOutAt)
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>{entry.durationHours.toFixed(2)}h</TableCell>
                  {canEdit ? (
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setEntryDialog({ entry })}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Adjust
                      </Button>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div></details></>
      )}

      {canViewPayPreview && paySummaries.length > 0 ? (
        <section className="mt-10">
          <h2 className="mb-3 text-lg font-semibold">Current pay period preview</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Hybrid employees receive the higher of hourly pay (with overtime after the weekly
            threshold) or commission. Configure defaults in{" "}
            <Link href="/settings/compensation" className="text-primary hover:underline">
              Compensation
            </Link>
            ; override rates per employee in{" "}
            <Link href="/settings/employees" className="text-primary hover:underline">
              Employees
            </Link>
            .
          </p>
          <div className="overflow-hidden rounded-lg border border-border bg-white">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Pay type</TableHead>
                  <TableHead>Clocked hours</TableHead>
                  <TableHead>OT hours</TableHead>
                  <TableHead>Hourly pay</TableHead>
                  <TableHead>Commission</TableHead>
                  <TableHead>Projected payout</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paySummaries.map((row) => (
                  <TableRow key={row.userId}>
                    <TableCell>{row.userName}</TableCell>
                    <TableCell>{row.payType ?? "—"}</TableCell>
                    <TableCell>{row.clockedHours.toFixed(2)}h</TableCell>
                    <TableCell>
                      {row.overtimeHours != null && row.overtimeHours > 0
                        ? `${row.overtimeHours.toFixed(2)}h`
                        : "—"}
                    </TableCell>
                    <TableCell>{formatCurrency(row.hourlyPay)}</TableCell>
                    <TableCell>{formatCurrency(row.commissionPay)}</TableCell>
                    <TableCell className="font-medium">{formatCurrency(row.projectedPayout)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}
      {entryDialog ? (
        <TimesheetEditDialog
          entry={entryDialog.entry}
          employees={employees}
          selectedEmployeeId={employees.some((employee) => employee.id === userId) ? userId : ""}
          onClose={() => setEntryDialog(null)}
          onSaved={handleEntrySaved}
        />
      ) : null}
    </ContentArea>
  );
}
