type CsvRecord = Record<string, unknown>;

type ExportCompetitor = CsvRecord & {
  id: string;
  name: string;
  domain: string | null;
  profiles: Array<CsvRecord & {
    snapshots: CsvRecord[];
    services: CsvRecord[];
    reviews: CsvRecord[];
  }>;
  auditSnapshots: CsvRecord[];
  backlinkSnapshots: CsvRecord[];
};

const headers = [
  "competitor_id", "competitor_name", "competitor_domain", "record_type",
  "record_id", "parent_id", "captured_at", "label", "url", "data_json",
];

function asObject(value: unknown): CsvRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as CsvRecord : {};
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function csvCell(value: unknown) {
  const raw = value == null ? "" : value instanceof Date ? value.toISOString() : String(value);
  const safe = typeof value === "string" && /^(?:\s*[=+\-@]|[\t\r\n])/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function buildCompetitorCsv(competitors: ExportCompetitor[]) {
  const lines = [headers.join(",")];
  for (const { profiles, auditSnapshots, backlinkSnapshots, ...brand } of competitors) {
    const add = (
      type: string,
      data: unknown,
      parent: CsvRecord = brand,
      label?: unknown,
      url?: unknown,
      index?: number,
    ) => {
      const record = asObject(data);
      const id = index === undefined ? record.id : `${parent.id}:${type}:${index + 1}`;
      lines.push([
        brand.id, brand.name, brand.domain, type, id, type === "competitor" ? "" : parent.id,
        record.capturedAt ?? parent.capturedAt, label, url, JSON.stringify(data),
      ].map(csvCell).join(","));
    };

    add("competitor", brand, brand, brand.name, brand.websiteUrl);
    for (const { snapshots, services, reviews, ...profile } of profiles) {
      add("gbp_location", profile, brand, profile.title, profile.websiteUrl);
      for (const snapshot of snapshots) add("gbp_snapshot", snapshot, profile, profile.title);
      for (const service of services) add("gbp_service", service, profile, service.name);
      for (const review of reviews) add("gbp_review", review, profile, review.publishedAt);
    }
    for (const { websiteJson, organicJson, reviewMetrics, ...audit } of auditSnapshots) {
      add("audit", audit, brand, audit.status);
      if (websiteJson != null) {
        const { sections, topPages, ...website } = asObject(websiteJson);
        add("website", website, audit, undefined, website.sourceUrl);
        asList(sections).forEach((section, index) =>
          add("website_section", section, audit, asObject(section).name, undefined, index));
        asList(topPages).forEach((page, index) =>
          add("website_page", page, audit, undefined, page, index));
      }
      asList(organicJson).forEach((result, index) => {
        const item = asObject(result);
        add("organic_result", result, audit, item.title ?? item.type, item.url, index);
      });
      if (reviewMetrics != null) {
        const { reviewDetails, ...metrics } = asObject(reviewMetrics);
        add("review_metrics", metrics, audit, metrics.status);
        asList(reviewDetails).forEach((review, index) =>
          add("review_source_result", review, audit, asObject(review).timestamp, undefined, index));
      }
    }
    for (const { rawJson, ...backlinks } of backlinkSnapshots) {
      const { sampleBacklinks, ...summary } = asObject(rawJson);
      add("backlink_summary", { ...backlinks, rawJson: summary }, brand, backlinks.domain);
      asList(sampleBacklinks).forEach((link, index) => {
        const item = asObject(link);
        add("backlink_source", link, backlinks, item.domain_from, item.url_from, index);
      });
    }
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
