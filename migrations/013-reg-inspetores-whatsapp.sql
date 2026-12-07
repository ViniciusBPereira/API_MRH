ALTER TABLE reg_carteira_contato ADD COLUMN inspetores jsonb;

CREATE TABLE reg_whatsapp_lote (
  id uuid PRIMARY KEY,
  autor uuid NOT NULL REFERENCES platform_users(id),
  carteira text NOT NULL,
  criado timestamptz NOT NULL DEFAULT now(),
  resultado jsonb
);
