CREATE TABLE IF NOT EXISTS ssma_config (
  id int PRIMARY KEY CHECK(id=1), dados jsonb NOT NULL DEFAULT '{}', atualizado timestamptz DEFAULT now()
);
INSERT INTO ssma_config(id) VALUES(1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS ssma_acidentes (
  id uuid PRIMARY KEY, protocolo bigserial UNIQUE NOT NULL, dados jsonb NOT NULL,
  ocorrido timestamptz NOT NULL, criado timestamptz NOT NULL DEFAULT now(),
  etapa text NOT NULL DEFAULT 'Recebido', tratamento jsonb NOT NULL DEFAULT '{}',
  classificado timestamptz, encerrado timestamptz, revisao int NOT NULL DEFAULT 1,
  acesso text UNIQUE, historico jsonb NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS ssma_ordem ON ssma_acidentes(criado DESC);
CREATE TABLE IF NOT EXISTS ssma_anexos (
  id uuid PRIMARY KEY, acidente uuid NOT NULL REFERENCES ssma_acidentes(id),
  tipo text NOT NULL, mime text NOT NULL, arquivo bytea NOT NULL, criado timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ssma_alertas (
  acidente uuid NOT NULL REFERENCES ssma_acidentes(id), canal text NOT NULL,
  estado text NOT NULL DEFAULT 'Pendente', detalhe text DEFAULT '', atualizado timestamptz DEFAULT now(),
  tentativas int NOT NULL DEFAULT 0, PRIMARY KEY(acidente,canal)
);

CREATE TABLE IF NOT EXISTS ssma_lideres (
  id uuid PRIMARY KEY, nome text NOT NULL, telefone text NOT NULL, criado timestamptz DEFAULT now()
);
ALTER TABLE ssma_acidentes ADD COLUMN IF NOT EXISTS lider_id uuid REFERENCES ssma_lideres(id);
