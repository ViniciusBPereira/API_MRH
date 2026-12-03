CREATE TABLE reg_nc_anexo (
 id uuid PRIMARY KEY, nc uuid NOT NULL REFERENCES reg_nc(id),
 autor uuid NOT NULL REFERENCES platform_users(id), criado timestamptz NOT NULL DEFAULT now(),
 nome text NOT NULL, mime text NOT NULL, arquivo bytea NOT NULL
);
CREATE INDEX reg_nc_anexo_nc ON reg_nc_anexo(nc,criado);
