import { businessHours, normalizeOrganicResult } from "./competitor-source-data";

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
  "run_id", "point_id", "keyword", "surface", "search_latitude", "search_longitude", "rank_group", "rank_absolute",
];

type GeographicExport = {
  points: CsvRecord[];
  runs: CsvRecord[];
  rankings: Array<CsvRecord & { point: CsvRecord; run: CsvRecord }>;
};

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

export function buildCompetitorCsv(competitors: ExportCompetitor[], geographic?: GeographicExport) {
  const lines = [headers.join(",")];
  const append = (row: unknown[]) => lines.push(row.map(csvCell).join(","));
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
      append([
        brand.id, brand.name, brand.domain, type, id, type === "competitor" ? "" : parent.id,
        record.capturedAt ?? parent.capturedAt, label, url, JSON.stringify(data),
        "", "", "", "", "", "", "", "",
      ]);
    };

    add("competitor", brand, brand, brand.name, brand.websiteUrl);
    for (const { snapshots, services, reviews, ...profile } of profiles) {
      add("gbp_location", profile, brand, profile.title, profile.websiteUrl);
      for (const snapshot of snapshots) {
        const workHours = snapshot.workHours ?? businessHours(snapshot.rawJson);
        const rawServices = asObject(snapshot.rawJson).services;
        add("gbp_snapshot", {
          ...snapshot,
          workHours,
          servicesStatus: Array.isArray(rawServices) ? "RETURNED" : "NOT_RETURNED",
        }, profile, profile.title);
      }
      for (const service of services) add("gbp_service", service, profile, service.name);
      for (const review of reviews) add("gbp_review", review, profile, review.publishedAt);
    }
    for (const { websiteJson, organicJson, reviewMetrics, ...audit } of auditSnapshots) {
      add("audit", audit, brand, audit.status);
      if (websiteJson != null) {
        const { sections, topPages, pageAnalysis, websiteServices, ...website } = asObject(websiteJson);
        add("website", website, audit, undefined, website.sourceUrl);
        asList(sections).forEach((section, index) =>
          add("website_section", section, audit, asObject(section).name, undefined, index));
        const metricsByUrl = new Map(asList(pageAnalysis).flatMap((value) => {
          const page = asObject(value);
          return [[page.url, page] as const, ...(page.finalUrl ? [[page.finalUrl, page] as const] : [])];
        }));
        asList(topPages).forEach((page, index) => {
          const analysis = metricsByUrl.get(page);
          add("website_page", analysis
            ? { ...analysis, analysisStatus: analysis.error ? "UNAVAILABLE" : "ANALYZED" }
            : { url: page, analysisStatus: "NOT_ANALYZED" }, audit, analysis?.title, page, index);
        });
        asList(websiteServices).forEach((value, index) => {
          const service = asObject(value);
          add("website_service", service, audit, service.name, service.url, index);
        });
      }
      asList(organicJson).forEach((result, index) => {
        const item = asObject(normalizeOrganicResult(result));
        add("organic_result", item, audit, item.title ?? item.type, item.url, index);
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
  if (geographic) {
    const brands = new Map(competitors.map((competitor) => [competitor.id, competitor]));
    const brandsByListing = new Map<unknown, ExportCompetitor>();
    for (const competitor of competitors) {
      for (const profile of competitor.profiles) {
        if (profile.placeId) brandsByListing.set(`place:${profile.placeId}`, competitor);
        if (profile.cid) brandsByListing.set(`cid:${profile.cid}`, competitor);
      }
    }
    for (const point of geographic.points) {
      append(["", "", "", "geo_grid_point", point.id, "", point.createdAt, point.label, "", JSON.stringify(point),
        "", point.id, "", "", point.latitude, point.longitude, "", ""]);
    }
    for (const run of geographic.runs) {
      append(["", "", "", "geo_scan_run", run.id, "", run.createdAt, run.status, "", JSON.stringify(run),
        run.id, "", run.keyword, run.surface, "", "", "", ""]);
    }
    for (const { point, run, ...ranking } of geographic.rankings) {
      const brand = brands.get(String(ranking.competitorId)) ??
        brandsByListing.get(`place:${ranking.placeId}`) ?? brandsByListing.get(`cid:${ranking.cid}`);
      const raw = asObject(normalizeOrganicResult(ranking.rawJson));
      append([brand?.id, brand?.name, brand?.domain, "geo_ranking", ranking.id, run.id, ranking.capturedAt,
        ranking.businessName, raw.url, JSON.stringify({ ...ranking, rawJson: raw }),
        run.id, point.id, run.keyword, run.surface, point.latitude, point.longitude, ranking.rankGroup, ranking.rankAbsolute]);
    }
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
