CREATE TABLE reg_auditoria_link (
  id uuid PRIMARY KEY,
  auditoria uuid NOT NULL REFERENCES reg_auditoria(auditoria),
  token_hash text NOT NULL UNIQUE,
  criado_por uuid NOT NULL REFERENCES platform_users(id),
  expira_em timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  entregas jsonb NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE reg_nc_anexo ADD COLUMN operador text;
