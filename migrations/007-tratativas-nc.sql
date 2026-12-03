CREATE TABLE reg_nc (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 auditoria uuid NOT NULL, pergunta_id uuid NOT NULL, numero integer NOT NULL,
 pergunta text NOT NULL, contrato text, origem jsonb NOT NULL,
 presente boolean NOT NULL DEFAULT true, responsavel uuid REFERENCES platform_users(id),
 prazo date, estado text NOT NULL DEFAULT 'Aberta' CHECK (estado IN ('Aberta','Em tratativa','Tratada')),
 nota text NOT NULL DEFAULT '', conclusao timestamptz, versao integer NOT NULL DEFAULT 1,
 UNIQUE(auditoria,pergunta_id)
);
CREATE INDEX reg_nc_numero ON reg_nc(numero);
CREATE TABLE reg_nc_evento (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), nc uuid NOT NULL REFERENCES reg_nc(id),
 autor uuid NOT NULL REFERENCES platform_users(id), criado timestamptz NOT NULL DEFAULT now(),
 tipo text NOT NULL, detalhe jsonb NOT NULL
);
CREATE INDEX reg_nc_historico ON reg_nc_evento(nc,criado);
CREATE TABLE reg_nc_sync (id integer PRIMARY KEY CHECK(id=1), ultima timestamptz NOT NULL);
