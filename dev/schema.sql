-- Exclusivo para banco local vazio. NUNCA aplicar para substituir o schema de produção.
CREATE TABLE contracts (
 id bigserial PRIMARY KEY, contract text NOT NULL, client text, unit text, business_partner text NOT NULL,
 leadership_responsible text, headcount integer, monitoring_status text DEFAULT 'Em acompanhamento',
 status_observation text DEFAULT '', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
CREATE TABLE visits (
 id bigserial PRIMARY KEY, contract_id bigint NOT NULL REFERENCES contracts(id), visit_date date NOT NULL,
 employees_approached integer, turnover numeric, absenteeism numeric, he_inefficiency numeric,
 open_positions numeric, replacement_days numeric, labor_actions integer, warnings integer, enps numeric,
 root_cause jsonb DEFAULT '[]', evidence text, overview text,
 leadership_score numeric, climate_score numeric, structure_score numeric, customer_score numeric,
 indicator_score numeric, pillar_score numeric, final_score numeric, classification text, priority text,
 executive_opinion text, diagnosis jsonb DEFAULT '{}', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
CREATE TABLE tracking (
 id bigserial PRIMARY KEY, contract_id bigint NOT NULL REFERENCES contracts(id), reference_month date NOT NULL,
 turnover numeric, absenteeism numeric, he_inefficiency numeric, open_positions numeric, replacement_days numeric,
 headcount integer, labor_actions integer, notes text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
CREATE TABLE action_plans (
 id bigserial PRIMARY KEY, contract_id bigint NOT NULL REFERENCES contracts(id), description text NOT NULL,
 execution_plan text, indicators text, responsible text, due_date date, status text DEFAULT 'A fazer',
 files jsonb DEFAULT '[]', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
CREATE TABLE punctual_actions (
 id bigserial PRIMARY KEY, contract_id bigint NOT NULL REFERENCES contracts(id), action_date date,
 action_description text, schedule text, visit_data text, completion_date date, status text DEFAULT 'A fazer',
 files jsonb DEFAULT '[]', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
CREATE TABLE corp_rondas (
 tarefa_numero bigint PRIMARY KEY, cr text, nome_departamento text, nome_roteiro text, nome_cliente text,
 nome_guarda text, numero_dispositivo text, hora_chegada timestamp, evento text,
 processing_mode_for_alarm text, remark text, synced_at timestamptz DEFAULT now()
);
CREATE INDEX ON corp_rondas(cr,hora_chegada DESC);
CREATE TABLE sync_control(name text PRIMARY KEY,last_sync_at timestamptz,last_tarefa_numero bigint);
