import { addZonedDays, resolveCompanyTimezone, zonedDateInputValue, zonedWallTimeInputToUtc } from "@/lib/datetime/zoned";

export function draftWindow(zone: string | null | undefined, now = new Date()) {
  const tz = resolveCompanyTimezone(zone);
  const date = zonedDateInputValue(addZonedDays(now, 1, tz), tz);
  return { date, startAt: zonedWallTimeInputToUtc(date + "T09:00", tz),
    endAt: zonedWallTimeInputToUtc(date + "T11:00", tz) };
}
