INSERT INTO platform_users (id, nome, email, senha_hash)
VALUES ('cca459c9-6ee5-44c6-acbe-55e0b053dc7c', 'Automação do Regulatório', 'regulatorio-automacao@plataforma.invalid', 'login-desabilitado')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE reg_nc_sync ADD COLUMN ultima_automatica timestamptz, ADD COLUMN ultima_completa timestamptz;
UPDATE reg_nc_sync SET ultima_completa=ultima;

CREATE TABLE reg_nc_contatos_cr (
  cr text PRIMARY KEY,
  gerente text[] NOT NULL,
  supervisor text[] NOT NULL
);

CREATE TABLE reg_nc_aviso_whatsapp (
  auditoria uuid NOT NULL REFERENCES reg_auditoria(auditoria),
  telefone text NOT NULL,
  estado text NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente','enviado','incerto','falhou','cancelado')),
  atualizado timestamptz NOT NULL DEFAULT now(),
  detalhe text,
  PRIMARY KEY (auditoria, telefone)
);
CREATE INDEX reg_nc_aviso_pendente ON reg_nc_aviso_whatsapp (atualizado) WHERE estado='pendente';
