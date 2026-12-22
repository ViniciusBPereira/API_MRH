-- A execução automática não pertence a uma conta de usuário.
ALTER TABLE rh_importacoes ALTER COLUMN usuario DROP NOT NULL;
ALTER TABLE rh_importacoes ADD CONSTRAINT rh_importacoes_autor
  CHECK (usuario IS NOT NULL OR origem='Automática');

CREATE TABLE rh_agenda (
  dia date PRIMARY KEY,
  inicio timestamptz NOT NULL DEFAULT now(),
  fim timestamptz,
  estado text NOT NULL DEFAULT 'executando' CHECK (estado IN ('executando','concluida','falha'))
);
