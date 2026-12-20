-- Storm-only booking receipts. No campaign or profile consent is inferred from this record.
CREATE TABLE IF NOT EXISTS storm_web_booking (
  company_id text NOT NULL, request_key text NOT NULL, visit_id text UNIQUE,
  phone text NOT NULL, source text NOT NULL, evidence text, consent_text text,
  approved_at timestamptz, recorded_at timestamptz NOT NULL DEFAULT now(),
  request_hash text NOT NULL, code_hash text UNIQUE, pending jsonb, expires_at timestamptz,
  PRIMARY KEY(company_id,request_key), UNIQUE(company_id,source,evidence)
);
CREATE INDEX IF NOT EXISTS storm_web_booking_expiry ON storm_web_booking(expires_at) WHERE pending IS NOT NULL;
