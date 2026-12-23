ALTER TABLE rh_entrevistas ADD COLUMN acesso_geral text UNIQUE,
  ADD COLUMN expira_geral timestamptz;
CREATE INDEX rh_matricula_pendente ON rh_entrevistas ((dados->>'matricula'))
  WHERE NOT bloqueada AND respondido IS NULL;
