ALTER TABLE rh_entrevistas ADD COLUMN telefone text, ADD COLUMN telefone_autor uuid REFERENCES platform_users(id),
 ADD COLUMN telefone_em timestamptz;
CREATE TABLE rh_contatos (
 id bigserial PRIMARY KEY, mrh text NOT NULL REFERENCES rh_entrevistas(mrh),
 usuario uuid NOT NULL REFERENCES platform_users(id), registrado timestamptz NOT NULL DEFAULT now(),
 dia date NOT NULL, situacao text NOT NULL CHECK (situacao IN ('Contato realizado','Sem sucesso','Tentativa de WhatsApp'))
);
CREATE INDEX rh_contatos_ultimo ON rh_contatos(mrh,dia DESC,id DESC);
