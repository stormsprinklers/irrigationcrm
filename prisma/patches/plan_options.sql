ALTER TABLE "MaintenancePlan"
 ADD COLUMN IF NOT EXISTS "sourceOptionId" TEXT,
 ADD COLUMN IF NOT EXISTS "includedZones" INTEGER NOT NULL DEFAULT 8,
 ADD COLUMN IF NOT EXISTS "extraZonePrice" DECIMAL(10,2) NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS "saleCommission" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "PropertyMaintenancePlan"
 ADD COLUMN IF NOT EXISTS "zoneCount" INTEGER,
 ADD COLUMN IF NOT EXISTS "soldById" TEXT,
 ADD COLUMN IF NOT EXISTS "agreementSigner" TEXT,
 ADD COLUMN IF NOT EXISTS "agreementSignedAt" TIMESTAMP(3),
 ADD COLUMN IF NOT EXISTS "saleEstimateId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "PropertyMaintenancePlan_saleEstimateId_key" ON "PropertyMaintenancePlan"("saleEstimateId");
ALTER TABLE "Estimate" ADD COLUMN IF NOT EXISTS "planOffer" JSONB;

ALTER TABLE "MaintenancePlanBillingPeriod" ADD COLUMN IF NOT EXISTS "stripeInvoiceId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "MaintenancePlanBillingPeriod_stripeInvoiceId_key" ON "MaintenancePlanBillingPeriod"("stripeInvoiceId");

-- A field sale stays bound to one Stripe checkout until it expires or settles.
ALTER TABLE "PropertyMaintenancePlan" ADD COLUMN IF NOT EXISTS "fieldCheckoutKey" TEXT;
ALTER TABLE "PropertyMaintenancePlan" ADD COLUMN IF NOT EXISTS "fieldCheckoutId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "PropertyMaintenancePlan_fieldCheckoutId_key"
  ON "PropertyMaintenancePlan" ("fieldCheckoutId");
