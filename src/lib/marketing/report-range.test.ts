import test from "node:test";
import assert from "node:assert/strict";
import { MARKETING_REPORT_MAX_DAYS, parseMarketingReportRange } from "./report-range";

test("marketing report presets support a one-year range", () => {
  const range = parseMarketingReportRange(
    new URLSearchParams({ days: "365" }),
    new Date("2026-12-04T18:00:00.000Z")
  );
  assert.equal(range.days, 365);
  assert.equal(range.startDate, "2025-12-05");
  assert.equal(range.endDate, "2026-12-04");
});

test("marketing report custom ranges validate the shared availability window", () => {
  assert.throws(
    () => parseMarketingReportRange(
      new URLSearchParams({ start: "2025-01-01", end: "2026-12-04" }),
      new Date("2026-12-04T18:00:00.000Z")
    ),
    new RegExp(String(MARKETING_REPORT_MAX_DAYS))
  );
});

