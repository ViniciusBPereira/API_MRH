-- Os IDs determinísticos vêm de 001-platform. Só inicializamos permissões de
-- contas importadas ainda sem acesso; decisões administrativas são preservadas.
DO $$
BEGIN
  IF to_regclass('public.usuarios') IS NOT NULL AND to_regclass('public.corp_rondas_usuarios') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM usuarios u JOIN corp_rondas_usuarios r
               ON lower(trim(r.email)) = lower(trim(u.email))) THEN
      RAISE EXCEPTION 'Há e-mails nas duas origens. Defina o acesso dos casos coincidentes na cópia antes de continuar.';
    END IF;
  END IF;
  IF to_regclass('public.usuarios') IS NOT NULL THEN
    UPDATE platform_users p SET permissions='{"radar360":["view"]}'::jsonb
      FROM usuarios u WHERE p.id=md5('usuarios:' || u.id::text)::uuid
        AND p.email=lower(trim(u.email)) AND p.role='user' AND p.permissions='{}'::jsonb;
  END IF;
  IF to_regclass('public.corp_rondas_usuarios') IS NOT NULL THEN
    UPDATE platform_users p SET permissions='{"rondas":["view"]}'::jsonb
      FROM corp_rondas_usuarios r WHERE p.id=md5('rondas:' || r.id::text)::uuid
        AND p.email=lower(trim(r.email)) AND p.role='user' AND p.permissions='{}'::jsonb;
  END IF;
END $$;
