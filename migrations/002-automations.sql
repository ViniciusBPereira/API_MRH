CREATE TABLE automation_agents (
 id uuid PRIMARY KEY, name varchar(120) NOT NULL, platform text NOT NULL CHECK(platform IN ('windows','linux')),
 token_hash text NOT NULL UNIQUE, enabled boolean NOT NULL DEFAULT true,
 instance_id uuid, lease_until timestamptz, last_seen timestamptz, version text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE automations (
 id uuid PRIMARY KEY, name varchar(160) NOT NULL, description text NOT NULL DEFAULT '',
 agent_id uuid NOT NULL REFERENCES automation_agents(id), runtime text NOT NULL CHECK(runtime IN ('python','node')),
 entrypoint text NOT NULL, arguments jsonb NOT NULL DEFAULT '[]', package_sha256 text NOT NULL,
 package_bytes bigint NOT NULL, package_root text NOT NULL DEFAULT '', file_count integer NOT NULL,
 enabled boolean NOT NULL DEFAULT true, desired_state text NOT NULL DEFAULT 'stopped',
 interval_seconds integer NOT NULL DEFAULT 0 CHECK(interval_seconds=0 OR interval_seconds>=60),
 timeout_seconds integer NOT NULL DEFAULT 3600 CHECK(timeout_seconds BETWEEN 30 AND 86400),
 next_run_at timestamptz, last_error text, consecutive_failures integer NOT NULL DEFAULT 0,
 delete_requested_at timestamptz, deleted_at timestamptz,
 created_by uuid REFERENCES platform_users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE automation_runs (
 id uuid PRIMARY KEY, automation_id uuid NOT NULL REFERENCES automations(id),
 status text NOT NULL CHECK(status IN ('queued','starting','running','paused','succeeded','failed','cancelled')),
 instance_id uuid, requested_by uuid REFERENCES platform_users(id),
 queued_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, finished_at timestamptz,
 exit_code integer, error text, logs text NOT NULL DEFAULT '', log_truncated boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX automation_one_active ON automation_runs(automation_id) WHERE status IN ('queued','starting','running','paused');
CREATE INDEX automation_runs_history ON automation_runs(automation_id,queued_at DESC);
CREATE TABLE automation_alerts (
 id bigserial PRIMARY KEY, automation_id uuid NOT NULL REFERENCES automations(id), run_id uuid REFERENCES automation_runs(id),
 message text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), acknowledged_at timestamptz, acknowledged_by uuid REFERENCES platform_users(id)
);
