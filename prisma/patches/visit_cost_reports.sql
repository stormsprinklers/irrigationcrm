ALTER TABLE "PriceBookItem" ADD COLUMN IF NOT EXISTS "otherDirectCost" DECIMAL(10,2);
CREATE TABLE IF NOT EXISTS "VisitCostReport" (
  "id" TEXT PRIMARY KEY,
  "visitId" TEXT NOT NULL REFERENCES "ScheduledJob"("id") ON DELETE CASCADE,
  "submittedBy" TEXT NOT NULL,
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expected" JSONB NOT NULL,
  "actual" JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS "VisitCostReport_visitId_submittedAt_idx" ON "VisitCostReport"("visitId","submittedAt");

-- Storm 2027 Costing sheet, other direct expenses only. Keep subsequent edits.
UPDATE "PriceBookItem" AS i SET "otherDirectCost" = v.amount
FROM (VALUES
  ('storm27-svc-62be3f4c0ec129f0a6c3',10),
  ('storm27-svc-87efe7d2e884074870a4',3),
  ('storm27-svc-767bcf6ee3450405104b',15),
  ('storm27-svc-e516f3d31258727172e8',80)
) AS v(id,amount), "PriceBookCategory" AS c
WHERE i.id=v.id AND c.id=i."categoryId" AND c."companyId"='seed-company'
AND i."otherDirectCost" IS NULL;
