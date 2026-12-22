CREATE TABLE rh_entrevistas (
  mrh text PRIMARY KEY,
  dados jsonb NOT NULL,
  ultimo_dia date NOT NULL,
  bloqueada boolean NOT NULL DEFAULT false,
  atualizado timestamptz NOT NULL DEFAULT now(),
  convite text UNIQUE,
  validade timestamptz,
  respostas jsonb,
  respondido timestamptz,
  CHECK ((respostas IS NULL) = (respondido IS NULL))
);
CREATE INDEX rh_periodo ON rh_entrevistas(ultimo_dia DESC,mrh);
CREATE TABLE rh_importacoes (
  id bigserial PRIMARY KEY, criado timestamptz NOT NULL DEFAULT now(),
  usuario uuid NOT NULL, origem text NOT NULL, recebidas int NOT NULL,
  gravadas int NOT NULL, bloqueadas int NOT NULL
);
