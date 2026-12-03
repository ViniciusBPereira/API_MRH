-- O CR original continua válido durante a atualização dos clientes.
ALTER TABLE platform_users ADD COLUMN IF NOT EXISTS crs text[];
UPDATE platform_users SET crs = ARRAY[cr::text] WHERE crs IS NULL AND cr IS NOT NULL;
