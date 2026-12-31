-- Only opaque digests and internal references. No addresses or design files.
CREATE TABLE IF NOT EXISTS radar_installation (
  digest text PRIMARY KEY,
  phase text NOT NULL CHECK (phase IN ('launch','editing','complete')),
  company_id text NOT NULL,
  user_id text NOT NULL,
  session_id text NOT NULL,
  estimate_id text NOT NULL REFERENCES "Estimate"("id") ON DELETE CASCADE,
  option_id text NOT NULL REFERENCES "EstimateOption"("id") ON DELETE CASCADE,
  target_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS radar_installation_expiry ON radar_installation(expires_at);

CREATE TABLE IF NOT EXISTS radar_installation_insurance (
  company_id text PRIMARY KEY,
  blob_url text NOT NULL,
  expires date NOT NULL,
  guide_hash text NOT NULL,
  approved_by text NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now()
);

-- Staff-only. Never place these fields in designExportMetadata or portal documents.
CREATE TABLE IF NOT EXISTS radar_installation_budget (
  option_id text PRIMARY KEY REFERENCES "EstimateOption"("id") ON DELETE CASCADE,
  company_id text NOT NULL,
  estimate_id text NOT NULL REFERENCES "Estimate"("id") ON DELETE CASCADE,
  budget jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS radar_installation_work (
  visit_id text PRIMARY KEY REFERENCES "ScheduledJob"("id") ON DELETE CASCADE,
  company_id text NOT NULL,
  option_id text NOT NULL,
  budget jsonb NOT NULL,
  events jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS radar_installation_pricing (
  company_id text PRIMARY KEY,
  site_rules jsonb NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
