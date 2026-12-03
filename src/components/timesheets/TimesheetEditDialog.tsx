"use client";

import { useState } from "react";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ModalPortal } from "@/components/ui/ModalPortal";

import type { TimesheetEntryRow } from "@/lib/timesheets/queries";

export type TimesheetEntry = TimesheetEntryRow;

function localDateTimeValue(iso: string | null) {
  return iso ? format(new Date(iso), "yyyy-MM-dd'T'HH:mm") : "";
}

export function TimesheetEditDialog({
  entry,
  employees,
  selectedEmployeeId,
  onClose,
  onSaved,
}: {
  entry: TimesheetEntry | null;
  employees: { id: string; name: string }[];
  selectedEmployeeId: string;
  onClose: () => void;
  onSaved: (entry: TimesheetEntry) => void;
}) {
  const [employeeId, setEmployeeId] = useState(selectedEmployeeId);
  const [clockIn, setClockIn] = useState(() => localDateTimeValue(entry?.clockInAt ?? null));
  const [clockOut, setClockOut] = useState(() => localDateTimeValue(entry?.clockOutAt ?? null));
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const title = entry ? "Correct timesheet" : "Add timesheet entry";
  const saveError = entry ? "Failed to correct timesheet entry" : "Failed to add timesheet entry";

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!entry && !employeeId) {
      toast.error("Select an employee");
      return;
    }
    if (!clockIn) {
      toast.error("Clock-in time is required");
      return;
    }
    if (!reason.trim()) {
      toast.error("Enter a reason");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(entry ? `/api/timesheets/${entry.id}` : "/api/timesheets", {
        method: entry ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(entry ? {} : { userId: employeeId }),
          clockInAt: new Date(clockIn).toISOString(),
          clockOutAt: clockOut ? new Date(clockOut).toISOString() : null,
          reason: reason.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? saveError);
      toast.success(entry ? "Timesheet corrected" : "Timesheet entry added");
      onSaved(data.entry);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : saveError);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[300] flex items-center justify-center p-4">
        <button
          type="button"
          className="absolute inset-0 bg-black/50"
          aria-label="Close timesheet form"
          disabled={saving}
          onClick={onClose}
        />
        <form
          onSubmit={(event) => void save(event)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="timesheet-dialog-title"
          className="relative z-10 max-h-full w-full max-w-lg space-y-4 overflow-y-auto rounded-lg border border-border bg-white p-5 shadow-xl"
        >
          <div>
            <h2 id="timesheet-dialog-title" className="text-lg font-semibold">{title}</h2>
            {entry ? <p className="mt-1 text-sm text-muted-foreground">{entry.userName}</p> : null}
          </div>
          {!entry ? (
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="timesheet-employee">
                Employee
              </label>
              <select
                id="timesheet-employee"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={employeeId}
                onChange={(event) => setEmployeeId(event.target.value)}
                required
              >
                <option value="">Select an employee</option>
                {employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>{employee.name}</option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="timesheet-clock-in">
                Clock in
              </label>
              <Input
                id="timesheet-clock-in"
                type="datetime-local"
                value={clockIn}
                onChange={(event) => setClockIn(event.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="timesheet-clock-out">
                Clock out
              </label>
              <Input
                id="timesheet-clock-out"
                type="datetime-local"
                value={clockOut}
                onChange={(event) => setClockOut(event.target.value)}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                Leave blank only if the employee is still clocked in.
              </p>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="timesheet-reason">
              {entry ? "Reason for correction" : "Reason for adding entry"}
            </label>
            <textarea
              id="timesheet-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              maxLength={500}
              required
              placeholder={entry
                ? "Example: Employee forgot to clock out at 5:00 PM"
                : "Example: Employee forgot to clock in for this shift"}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {entry
              ? "The original times and correction reason are saved in the staff audit log."
              : "The new entry and reason are saved in the staff audit log."}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {saving ? "Saving..." : entry ? "Save correction" : "Add entry"}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
