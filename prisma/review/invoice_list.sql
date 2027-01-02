CREATE INDEX CONCURRENTLY IF NOT EXISTS "Invoice_companyId_createdAt_id_idx" ON "Invoice" ("companyId", "createdAt", "id");
