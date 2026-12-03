ALTER TABLE automation_agents ADD COLUMN health jsonb NOT NULL DEFAULT '{}';
ALTER TABLE automation_runs ADD COLUMN telemetry jsonb NOT NULL DEFAULT '{}';
