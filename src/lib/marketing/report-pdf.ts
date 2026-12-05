import { format } from "date-fns";
import { SimplePdf, type PdfMetric, type PdfTableColumn } from "@/lib/pdf/layout-pdf";

export type MarketingReportTable = {
  title?: string;
  description?: string;
  columns: PdfTableColumn[];
  rows: string[][];
  emptyMessage?: string;
  /** Included in CSV output but omitted from the human-readable PDF. */
  csvOnly?: boolean;
};

export type MarketingReportSection = {
  title: string;
  description?: string;
  metrics?: PdfMetric[];
  tables?: MarketingReportTable[];
  notes?: string[];
  pageBreakBefore?: boolean;
};

export type MarketingReportDocument = {
  title: string;
  company: {
    name: string;
    address?: string | null;
    city?: string | null;
    state?: string | null;
    zip?: string | null;
    phone?: string | null;
    website?: string | null;
    brandPrimaryColor?: string | null;
  };
  periodLabel: string;
  generatedAt: Date;
  sections: MarketingReportSection[];
};

function companyLine(company: MarketingReportDocument["company"]) {
  const cityState = [company.city, company.state].filter(Boolean).join(", ");
  const address = [company.address, [cityState, company.zip].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  return [address, company.phone, company.website].filter(Boolean).join("  |  ");
}

export function buildMarketingReportPdf(report: MarketingReportDocument) {
  const pdf = new SimplePdf(report.company.brandPrimaryColor);
  pdf.setFooter(`${report.company.name} | ${report.title}`);
  pdf.addMuted("MARKETING PERFORMANCE REPORT");
  pdf.addHeading(report.title);
  pdf.addSubheading(report.company.name);
  const contact = companyLine(report.company);
  if (contact) pdf.addMuted(contact);
  pdf.addSpacer(6);
  pdf.addBoldBody(`Reporting period: ${report.periodLabel}`);
  pdf.addMuted(`Generated ${format(report.generatedAt, "MMM d, yyyy 'at' h:mm a")}`);
  pdf.addRule();

  for (const section of report.sections) {
    if (section.pageBreakBefore) pdf.addPageBreak();
    pdf.addHeading(section.title);
    if (section.description) pdf.addMuted(section.description);
    if (section.metrics?.length) {
      pdf.addSpacer(4);
      pdf.addMetricGrid(section.metrics, 2);
    }
    for (const table of section.tables ?? []) {
      if (table.csvOnly) continue;
      if (table.title) pdf.addSubheading(table.title);
      if (table.description) pdf.addMuted(table.description);
      if (table.rows.length) pdf.addTable(table.columns, table.rows);
      else pdf.addMuted(table.emptyMessage ?? "No data was available for this section.");
    }
    for (const note of section.notes ?? []) pdf.addMuted(note);
    pdf.addSpacer(10);
  }

  return pdf.toBuffer();
}

function csvCell(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

/** Agent-friendly long-form CSV that preserves every metric, table cell, and report note. */
export function buildMarketingReportCsv(report: MarketingReportDocument) {
  const rows: string[][] = [[
    "report",
    "company",
    "period",
    "section",
    "subsection",
    "record_type",
    "row_number",
    "field",
    "value",
  ]];
  for (const section of report.sections) {
    for (const metric of section.metrics ?? []) {
      rows.push([
        report.title,
        report.company.name,
        report.periodLabel,
        section.title,
        "",
        "metric",
        "",
        metric.label,
        metric.hint ? `${metric.value} (${metric.hint})` : metric.value,
      ]);
    }
    for (const table of section.tables ?? []) {
      table.rows.forEach((row, rowIndex) => {
        table.columns.forEach((column, columnIndex) => {
          rows.push([
            report.title,
            report.company.name,
            report.periodLabel,
            section.title,
            table.title ?? "",
            "table_row",
            String(rowIndex + 1),
            column.label,
            String(row[columnIndex] ?? ""),
          ]);
        });
      });
    }
    for (const note of section.notes ?? []) {
      rows.push([
        report.title,
        report.company.name,
        report.periodLabel,
        section.title,
        "",
        "note",
        "",
        "note",
        note,
      ]);
    }
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

