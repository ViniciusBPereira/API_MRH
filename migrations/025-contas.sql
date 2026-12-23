ALTER TABLE platform_users
  ADD COLUMN IF NOT EXISTS senha_temporaria_ate timestamptz,
  ADD COLUMN IF NOT EXISTS excluido_em timestamptz;
ALTER TABLE platform_users ADD CONSTRAINT conta_excluida_inativa CHECK (excluido_em IS NULL OR NOT ativo);
