CREATE TABLE automation_uploads (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES platform_users(id),
 config jsonb NOT NULL, report jsonb NOT NULL, package_info jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours'
);
CREATE INDEX automation_upload_expiry ON automation_uploads(expires_at);
ALTER TABLE automations ADD COLUMN analysis jsonb;
ALTER TABLE automation_runs ADD COLUMN preview_until timestamptz;
ALTER TABLE automation_runs ADD COLUMN preview_jpeg bytea;
ALTER TABLE automation_runs ADD COLUMN preview_at timestamptz;
ALTER TABLE automation_runs ADD COLUMN preview_message text;
CREATE INDEX automation_preview_expiry ON automation_runs(preview_until) WHERE preview_until IS NOT NULL;
