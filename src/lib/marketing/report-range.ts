import { endOfDay, format, startOfDay, subDays } from "date-fns";

export const MARKETING_REPORT_MAX_DAYS = 487;

export type MarketingReportRange = {
  start: Date;
  end: Date;
  startDate: string;
  endDate: string;
  days: number;
  label: string;
};

function dateOnly(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year!, month! - 1, day!);
  return Number.isNaN(date.getTime()) || format(date, "yyyy-MM-dd") !== value ? null : date;
}

export function parseMarketingReportRange(searchParams: URLSearchParams, now = new Date()): MarketingReportRange {
  const customStart = dateOnly(searchParams.get("start"));
  const customEnd = dateOnly(searchParams.get("end"));

  let start: Date;
  let end: Date;
  if (customStart || customEnd) {
    if (!customStart || !customEnd) throw new Error("Choose both a start and end date");
    start = startOfDay(customStart);
    end = endOfDay(customEnd);
  } else {
    const requested = Number(searchParams.get("days") ?? "30");
    const days = Number.isFinite(requested) ? Math.floor(requested) : 30;
    if (days < 1 || days > MARKETING_REPORT_MAX_DAYS) {
      throw new Error(`Choose a report range from 1 to ${MARKETING_REPORT_MAX_DAYS} days`);
    }
    end = endOfDay(now);
    start = startOfDay(subDays(now, days - 1));
  }

  if (start > end) throw new Error("Start date must be on or before end date");
  if (end > endOfDay(now)) throw new Error("Report end date cannot be in the future");
  const days = Math.floor((startOfDay(end).getTime() - startOfDay(start).getTime()) / 86_400_000) + 1;
  if (days > MARKETING_REPORT_MAX_DAYS) {
    throw new Error(`Custom reports can span up to ${MARKETING_REPORT_MAX_DAYS} days`);
  }

  const startDate = format(start, "yyyy-MM-dd");
  const endDate = format(end, "yyyy-MM-dd");
  return {
    start,
    end,
    startDate,
    endDate,
    days,
    label: `${format(start, "MMM d, yyyy")} - ${format(end, "MMM d, yyyy")}`,
  };
}

