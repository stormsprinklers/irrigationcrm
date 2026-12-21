CREATE TABLE IF NOT EXISTS hiring_documents (
  applicant_id text PRIMARY KEY REFERENCES job_applicants(id) ON DELETE CASCADE,
  encrypted_photo text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS hiring_calendar_preferences (
  user_id text PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE,
  encrypted_token text,
  sms_enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS hiring_reminders (
  booking_id text PRIMARY KEY REFERENCES hiring_screen_bookings(id) ON DELETE CASCADE,
  applicant_consent boolean NOT NULL,
  applicant_claimed timestamptz,
  manager_claimed timestamptz
);
