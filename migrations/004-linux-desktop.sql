ALTER TABLE automation_agents ADD COLUMN capacity integer NOT NULL DEFAULT 1 CHECK(capacity BETWEEN 1 AND 8);
ALTER TABLE automation_agents ADD COLUMN capabilities jsonb NOT NULL DEFAULT '[]';
CREATE TABLE automation_inputs (
 id uuid PRIMARY KEY,
 run_id uuid NOT NULL REFERENCES automation_runs(id),
 actor_id uuid NOT NULL REFERENCES platform_users(id),
 payload text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '30 seconds'
);
CREATE INDEX automation_inputs_run ON automation_inputs(run_id,created_at);
