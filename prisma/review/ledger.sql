-- Additive and safe to replay. Never reduce the per-company high-water mark.
BEGIN;
CREATE TABLE IF NOT EXISTS "InvoiceCounter" (
  "companyId" text PRIMARY KEY,
  "lastNumber" bigint NOT NULL CHECK ("lastNumber" > 0)
);
INSERT INTO "InvoiceCounter" ("companyId", "lastNumber")
SELECT "companyId", GREATEST(count(*), max(substring("invoiceNumber" from '^INV-([0-9]{1,18})$')::bigint))
FROM "Invoice" GROUP BY "companyId"
ON CONFLICT ("companyId") DO UPDATE
SET "lastNumber" = GREATEST("InvoiceCounter"."lastNumber", EXCLUDED."lastNumber");

CREATE TABLE IF NOT EXISTS "CreateRequest" (
  "companyId" text NOT NULL,
  "actorId" text NOT NULL,
  "operation" text NOT NULL,
  "key" text NOT NULL,
  "digest" text NOT NULL,
  "recordId" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("companyId", "actorId", "operation", "key")
);
COMMIT;
