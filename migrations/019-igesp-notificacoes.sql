-- Histórico dos e-mails automáticos de visão geral do IGESP.
-- Somente cria tabela nova: nenhuma tabela existente é alterada.
-- Os destinatários são os usuários ativos com acesso ao IGESP (platform_users).
CREATE TABLE IF NOT EXISTS igesp_envios (
  id uuid PRIMARY KEY,
  conferencia_id uuid NOT NULL REFERENCES igesp_conferencias(id),
  usuario_id uuid NOT NULL REFERENCES platform_users(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  modo text NOT NULL,
  resultado jsonb NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS igesp_envios_conferencia_idx ON igesp_envios(conferencia_id, criado_em DESC);
