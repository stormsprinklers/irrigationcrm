"use client";

import { useEffect, useState } from "react";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useCompanySettings } from "@/components/settings/useCompanySettings";
import {
  DEFAULT_DIVISION_BOOKING_WINDOWS,
  dedupeNonOverlapping,
  parseDivisionBookingWindows,
  type BookingWindow,
  type DivisionBookingWindows,
} from "@/lib/schedule/open-time-slots";
import { toast } from "sonner";

function WindowsEditor({
  label,
  description,
  windows,
  onChange,
}: {
  label: string;
  description: string;
  windows: BookingWindow[];
  onChange: (windows: BookingWindow[]) => void;
}) {
  function updateWindow(index: number, patch: Partial<BookingWindow>) {
    onChange(
      windows.map((window, i) => (i === index ? { ...window, ...patch } : window))
    );
  }

  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="space-y-2">
        {windows.map((window, index) => (
          <div key={`${window.start}-${window.end}-${index}`} className="flex flex-wrap items-center gap-2">
            <Input
              type="time"
              className="w-[140px]"
              value={window.start}
              onChange={(e) => updateWindow(index, { start: e.target.value })}
            />
            <span className="text-xs text-muted-foreground">to</span>
            <Input
              type="time"
              className="w-[140px]"
              value={window.end}
              onChange={(e) => updateWindow(index, { end: e.target.value })}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(windows.filter((_, i) => i !== index))}
            >
              Remove
            </Button>
          </div>
        ))}
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange([...windows, { start: "08:00", end: "12:00" }])}
      >
        Add window
      </Button>
    </div>
  );
}

export default function SettingsBookingPage() {
  const { company, setCompany, loading, saving, save, failed, reloadSettings } = useCompanySettings();

  if (failed) return (
    <div role="alert" className="p-6 text-sm">
      Could not load settings. <button className="underline" onClick={reloadSettings}>Retry</button>
    </div>
  );
  if (loading || !company) {
    return (
      <ContentArea className="max-w-2xl">
        <PageHeader breadcrumb={["Settings", "Booking"]} title="Booking" />
        <p className="text-sm text-muted-foreground">Loading...</p>
      </ContentArea>
    );
  }

  const publicOrigin = (company.customerBaseUrl || company.appBaseUrl || "").replace(/\/$/, "");
  const radarBookingUrl = company.bookingSlug
    ? publicOrigin
      ? `${publicOrigin}/book/${company.bookingSlug}`
      : `/book/${company.bookingSlug}`
    : "Set a slug to generate a Radar booking URL";
  const customerFacingUrl =
    company.websiteBookingUrl?.trim() ||
    (company.bookingSlug && publicOrigin ? `${publicOrigin}/book/${company.bookingSlug}` : null);

  const divisionWindows = parseDivisionBookingWindows(company.divisionBookingWindows);

  function setDivisionWindows(next: DivisionBookingWindows) {
    setCompany({
      ...company!,
      divisionBookingWindows: {
        SERVICE: dedupeNonOverlapping(next.SERVICE),
        INSTALL: dedupeNonOverlapping(next.INSTALL),
      },
    });
  }

  return (
    <ContentArea className="max-w-2xl">
      <PageHeader
        breadcrumb={["Settings", "Booking"]}
        title="Online booking"
      />
      <div className="space-y-4 rounded-lg border border-border bg-white p-6">
        <div>
          <h3 className="font-semibold">Website booking</h3>
          <p className="mt-1 text-sm text-muted-foreground">{company.websiteBookingUrl ? "Link configured" : "No website link"} · Customers book through your website.</p>
        </div>
        <div>
          <label className="text-sm text-muted-foreground">Online booking URL</label>
          <Input
            className="mt-1"
            value={company.websiteBookingUrl ?? ""}
            onChange={(e) => setCompany({ ...company, websiteBookingUrl: e.target.value })}
            placeholder="https://www.stormsprinklers.com/booking"
          />
          <p className="mt-1 text-sm text-muted-foreground">Used for <code>{`{booking_link}`}</code> unless a campaign overrides it.</p>
        </div>
        <div>
          <label className="text-sm text-muted-foreground">Winterization booking URL (optional)</label>
          <Input
            className="mt-1"
            value={company.websiteWinterizationBookingUrl ?? ""}
            onChange={(e) =>
              setCompany({ ...company, websiteWinterizationBookingUrl: e.target.value })
            }
            placeholder="https://www.stormsprinklers.com/book-winterization"
          />
          <p className="mt-1 text-sm text-muted-foreground">Winterization requests select a week. Acknowledgements omit the link.</p>
        </div>
        {customerFacingUrl ? (
          <p className="text-sm text-muted-foreground">Customer-facing booking link: {customerFacingUrl}</p>
        ) : null}
      </div>

      <div className="mt-6 space-y-4 rounded-lg border border-border bg-white p-6">
        <div>
          <h3 className="font-semibold">Radar booking</h3>
          <p className="mt-1 text-sm text-muted-foreground">{company.onlineBookingEnabled ? "Enabled" : "Disabled"} · Bookings go to the Radar schedule.</p>
        </div>
        <label className="flex items-center gap-3 text-sm">
          <Checkbox
            checked={company.onlineBookingEnabled}
            onCheckedChange={(checked) =>
              setCompany({ ...company, onlineBookingEnabled: Boolean(checked) })
            }
          />
          Enable Radar online booking
        </label>
        <label className="flex items-start gap-3 text-sm">
          <Checkbox
            checked={Boolean(company.onlineBookingVirtualOnly)}
            onCheckedChange={(checked) =>
              setCompany({ ...company, onlineBookingVirtualOnly: Boolean(checked) })
            }
          />
          <span>
            Virtual appointments only
            <span className="mt-0.5 block text-xs text-muted-foreground">
              30-minute Google Meet consults. Use this for Chestnut &amp; Cheer (or any company
              that should not book on-site jobs from Radar).
            </span>
          </span>
        </label>
        <div>
          <label className="text-sm text-muted-foreground">Booking page slug</label>
          <Input
            className="mt-1"
            value={company.bookingSlug ?? ""}
            onChange={(e) => setCompany({ ...company, bookingSlug: e.target.value })}
            placeholder="storm-sprinklers"
          />
          <p className="mt-1 text-xs text-muted-foreground">
            Radar URL uses this company&apos;s customer domain (Settings → Customer portal).
          </p>
        </div>
        <div>
          <label className="text-sm text-muted-foreground">Lead time (hours)</label>
          <Input
            type="number"
            className="mt-1 max-w-[120px]"
            value={company.bookingLeadTimeHours}
            onChange={(e) =>
              setCompany({ ...company, bookingLeadTimeHours: Number(e.target.value) })
            }
          />
        </div>
        <div>
          <label className="text-sm text-muted-foreground">On-site slot length (minutes)</label>
          <Input
            type="number"
            min={15}
            max={480}
            className="mt-1 max-w-[120px]"
            value={company.onlineBookingSlotMinutes ?? 120}
            onChange={(e) =>
              setCompany({ ...company, onlineBookingSlotMinutes: Number(e.target.value) })
            }
          />
          <p className="mt-1 text-sm text-muted-foreground">Virtual consultations last 30 minutes.</p>
        </div>
        <p className="text-sm text-muted-foreground">Radar public URL: {radarBookingUrl}</p>
      </div>

      <div className="mt-6 space-y-4 rounded-lg border border-border bg-white p-6">
        <div>
          <h3 className="font-semibold">Open time slots</h3>
          <p className="mt-1 text-sm text-muted-foreground">Shows available times on the day schedule.</p>
        </div>
        <div>
          <label className="text-sm font-medium">Default arrival window (hours)</label>
          <Input
            type="number"
            min={1}
            max={12}
            step={1}
            className="mt-1 max-w-[120px]"
            value={company.arrivalWindowHours}
            onChange={(e) =>
              setCompany({ ...company, arrivalWindowHours: Number(e.target.value) })
            }
          />
          <p className="mt-1 text-xs text-muted-foreground">
            Used when an employee clicks the schedule to add a visit and in appointment
            notifications. Existing visits keep their current start and end times.
          </p>
        </div>
        <label className="flex items-center gap-3 text-sm">
          <Checkbox
            checked={company.openTimeSlotsEnabled !== false}
            onCheckedChange={(checked) =>
              setCompany({ ...company, openTimeSlotsEnabled: Boolean(checked) })
            }
          />
          Show Open Time Slots on schedule
        </label>
        <WindowsEditor
          label="Service"
          description="Default: 8–11, 11–2, 2–5"
          windows={divisionWindows.SERVICE}
          onChange={(SERVICE) => setDivisionWindows({ ...divisionWindows, SERVICE })}
        />
        <WindowsEditor
          label="Install"
          description="Default: full day 8–4"
          windows={divisionWindows.INSTALL}
          onChange={(INSTALL) => setDivisionWindows({ ...divisionWindows, INSTALL })}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            setCompany({
              ...company,
              divisionBookingWindows: structuredClone(DEFAULT_DIVISION_BOOKING_WINDOWS),
            })
          }
        >
          Reset to defaults
        </Button>
      </div>
      <div className="sticky bottom-0 flex justify-end border-t bg-background py-3">
        <Button size="sm" onClick={() => save(company)} disabled={saving}>{saving ? "Saving..." : "Save booking settings"}</Button>
      </div>
      <BookingPeopleAndMeet />
    </ContentArea>
  );
}

type BookingStaff = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  onlineBookingEnabled: boolean;
};

function BookingPeopleAndMeet() {
  const [staff, setStaff] = useState<BookingStaff[]>([]);
  const [staffState, setStaffState] = useState<"loading" | "error" | "ready">("loading");
  const [calendarError, setCalendarError] = useState(false);
  const [staffAttempt, retryStaff] = useState(0);
  const [attempt, retry] = useState(0);
  const [savingStaff, setSavingStaff] = useState(false);
  const [calendar, setCalendar] = useState<{
    configured: boolean;
    connected: boolean;
    email: string | null;
  } | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch("/api/settings/booking/staff", { signal })
      .then(async res => {
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!Array.isArray(data.staff)) throw new Error();
        if (!signal.aborted) {
          setStaff(data.staff);
          setStaffState("ready");
        }
      })
      .catch(() => { if (!signal.aborted) setStaffState("error"); });
    return () => controller.abort();
  }, [staffAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch("/api/settings/booking/google-calendar/status", { signal })
      .then(async res => {
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!signal.aborted) { setCalendar(data); setCalendarError(false); }
      })
      .catch(() => { if (!signal.aborted) setCalendarError(true); });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("calendar") === "connected") {
      toast.success("Google Calendar connected");
    }
    const error = params.get("error");
    if (error) toast.error(decodeURIComponent(error));
  }, []);

  async function saveStaff() {
    setSavingStaff(true);
    try {
      const res = await fetch("/api/settings/booking/staff", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabledUserIds: staff.filter((person) => person.onlineBookingEnabled).map((person) => person.id),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to save");
      setStaff(data.staff ?? staff);
      toast.success("Bookable people saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSavingStaff(false);
    }
  }

  async function disconnectCalendar() {
    setDisconnecting(true);
    try {
      const res = await fetch("/api/settings/booking/google-calendar", { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to disconnect");
      setCalendar((prev) => (prev ? { ...prev, connected: false, email: null } : prev));
      toast.success("Google Calendar disconnected");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to disconnect");
    } finally {
      setDisconnecting(false);
    }
  }

  return (
    <>
      <div className="mt-6 space-y-4 rounded-lg border border-border bg-white p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold">Who can take online bookings</h3>
            <p className="mt-1 text-sm text-muted-foreground">Only selected staff appear on Radar’s booking page. Busy times and approved leave are excluded.</p>
          </div>
          <Button size="sm" onClick={saveStaff} disabled={savingStaff || staffState !== "ready" || !staff.length}>
            {savingStaff ? "Saving..." : "Save people"}
          </Button>
        </div>
        {staffState === "error" ? <p role="alert">Could not load staff. <button className="underline" onClick={() => retryStaff(n => n + 1)}>Retry</button></p>
        : staffState === "loading" ? <p role="status">Loading staff...</p> : staff.length === 0 ? (
          <p className="text-sm text-muted-foreground">No employees found.</p>
        ) : (
          <div className="space-y-2">
            {staff.map((person) => (
              <label key={person.id} className="flex items-center gap-3 text-sm">
                <Checkbox
                  checked={person.onlineBookingEnabled}
                  disabled={person.status !== "ACTIVE"}
                  onCheckedChange={(checked) =>
                    setStaff((prev) =>
                      prev.map((row) =>
                        row.id === person.id
                          ? { ...row, onlineBookingEnabled: Boolean(checked) }
                          : row
                      )
                    )
                  }
                />
                <span>
                  {person.name}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {person.email}
                    {person.status !== "ACTIVE" ? " · archived" : ""}
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="mt-6 space-y-4 rounded-lg border border-border bg-white p-6">
        <div>
          <h3 className="font-semibold">Google Meet</h3>
          <p className="text-sm text-muted-foreground">
            Connect the company Google Calendar. Virtual bookings create a Meet event and email
            the customer (and assigned person) automatically.
          </p>
        </div>
        {calendarError ? <p role="alert">Could not load calendar status. <button className="underline" onClick={() => retry(n => n + 1)}>Retry</button></p> : !calendar ? <p role="status">Checking calendar...</p> : calendar.connected ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm">
              Connected{calendar.email ? ` as ${calendar.email}` : ""}.
            </p>
            <Button type="button" variant="outline" size="sm" asChild>
              <a href="/api/settings/booking/google-calendar">Reconnect</a>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disconnecting}
              onClick={disconnectCalendar}
            >
              Disconnect
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            {calendar && !calendar.configured ? (
              <p className="text-sm text-muted-foreground">
                Add GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET, then add this
                redirect URI in Google Cloud:{" "}
                <code className="text-xs">
                  /api/settings/booking/google-calendar/callback
                </code>
              </p>
            ) : null}
            <Button type="button" size="sm" asChild>
              <a href="/api/settings/booking/google-calendar">Connect Google Calendar</a>
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
