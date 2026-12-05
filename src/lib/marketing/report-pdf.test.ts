import test from "node:test";
import assert from "node:assert/strict";
import { buildMarketingReportCsv, buildMarketingReportPdf } from "./report-pdf";

test("marketing report PDF renders organized multi-page monthly data", () => {
  const rows = Array.from({ length: 60 }, (_, index) => [
    `Month ${index + 1}`,
    String(index * 10),
    String(index * 20),
  ]);
  const pdf = buildMarketingReportPdf({
    title: "SEO Performance Report",
    company: { name: "Storm Sprinklers", brandPrimaryColor: "#102341" },
    periodLabel: "Dec 5, 2025 - Dec 4, 2026",
    generatedAt: new Date("2026-12-04T18:00:00.000Z"),
    sections: [{
      title: "Website analytics",
      metrics: [
        { label: "Visitors", value: "1,234" },
        { label: "Conversions", value: "98" },
      ],
      tables: [{
        title: "Monthly website trend",
        columns: [
          { label: "Month", width: 2 },
          { label: "Visitors", align: "right" },
          { label: "Conversions", align: "right" },
        ],
        rows,
      }],
    }],
  });
  const content = pdf.toString("utf8");
  assert.ok(content.startsWith("%PDF-1.4"));
  assert.match(content, /\(SEO Performance Report\)/);
  assert.match(content, /\(Monthly website trend\)/);
  assert.match(content, /\/Type \/Pages .* \/Count [2-9]/);
  assert.match(content, /\(Page 1 of /);
  assert.match(content, /\(Page 2 of /);
});

test("marketing report CSV preserves complete CSV-only detail without crowding the PDF", () => {
  const report = {
    title: "Paid Advertising Executive Report",
    company: { name: "Storm Sprinklers" },
    periodLabel: "All time",
    generatedAt: new Date("2026-12-04T18:00:00.000Z"),
    sections: [{
      title: "Search terms",
      tables: [{
        title: "Search terms - complete CSV data",
        csvOnly: true,
        columns: [{ label: "Search term" }, { label: "Cost" }],
        rows: [["sprinkler repair near me", "125.50"]],
      }],
    }],
  };
  const csv = buildMarketingReportCsv(report);
  assert.match(csv, /sprinkler repair near me/);
  assert.match(csv, /125\.50/);
  const pdf = buildMarketingReportPdf(report).toString("utf8");
  assert.doesNotMatch(pdf, /sprinkler repair near me/);
});

