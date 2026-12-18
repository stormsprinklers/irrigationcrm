-- State is updated atomically after each production crawl.
CREATE TABLE IF NOT EXISTS "TechnicalSeoMonitor" (
  "companyId" text PRIMARY KEY REFERENCES "Company"("id") ON DELETE CASCADE,
  "state" jsonb NOT NULL DEFAULT '{}',
  "leaseUntil" timestamptz,
  "leaseId" text
);
CREATE TABLE IF NOT EXISTS "SeoCrawlerDaily" (
  "companyId" text NOT NULL REFERENCES "Company"("id") ON DELETE CASCADE,
  "day" date NOT NULL DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date,
  "bot" text NOT NULL,
  "hits" integer NOT NULL DEFAULT 1,
  PRIMARY KEY ("companyId", "day", "bot")
);
