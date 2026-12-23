CREATE TABLE aso_gerentes (
  cr text PRIMARY KEY, gerente text NOT NULL, email text NOT NULL DEFAULT ''
);
CREATE TABLE aso_lotes (
  id uuid PRIMARY KEY,
  usuario_id uuid NOT NULL REFERENCES platform_users(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  modo text NOT NULL DEFAULT 'rascunho' CHECK (modo IN ('rascunho','enviar')),
  aviso text
);
-- A planilha fica guardada somente até o rascunho ser salvo ou enviado pelo Outlook, por no máximo 7 dias.
CREATE TABLE aso_rascunhos (
  id uuid PRIMARY KEY,
  lote_id uuid NOT NULL REFERENCES aso_lotes(id) ON DELETE CASCADE,
  posicao integer NOT NULL,
  gerente text NOT NULL,
  email text NOT NULL DEFAULT '',
  assunto text NOT NULL,
  texto text NOT NULL,
  arquivo_nome text NOT NULL,
  arquivo bytea,
  estado text NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente','criando','pronto','sem_para','enviado','incerto','erro','cancelado')),
  detalhe text,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lote_id, posicao)
);
