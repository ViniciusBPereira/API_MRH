CREATE TABLE IF NOT EXISTS platform_users (
  id uuid PRIMARY KEY, nome varchar(160) NOT NULL, email varchar(254) NOT NULL UNIQUE,
  senha_hash text NOT NULL, role text NOT NULL DEFAULT 'user' CHECK(role IN ('admin','user')),
  ativo boolean NOT NULL DEFAULT false, cr varchar(30), permissions jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), ultimo_login timestamptz
);
CREATE TABLE IF NOT EXISTS platform_sessions (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS platform_sessions_user_idx ON platform_sessions(user_id);
CREATE TABLE IF NOT EXISTS platform_rate_limits(key text PRIMARY KEY,count integer NOT NULL,reset_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS platform_audit (
  id bigserial PRIMARY KEY, actor_id uuid REFERENCES platform_users(id), action text NOT NULL,
  target_id text, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS platform_events (
  id text PRIMARY KEY, state jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_events(id,state) VALUES ('principal', '{"version":1,"revision":0,"eventTitle":"Evento Grupo GPS","updatedAt":null,"guests":[],"managers":[],"history":[]}') ON CONFLICT DO NOTHING;

-- Importação preserva hashes; nenhum acesso a aplicações é concedido automaticamente.
DO $$ BEGIN
  IF to_regclass('public.usuarios') IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM usuarios GROUP BY lower(trim(email)) HAVING count(*)>1) THEN
      RAISE EXCEPTION 'E-mails duplicados em usuarios. Resolva na cópia de homologação antes de migrar.';
    END IF;
    INSERT INTO platform_users(id,nome,email,senha_hash,ativo,ultimo_login)
    SELECT md5('usuarios:' || id::text)::uuid,nome,lower(trim(email)),senha_hash,coalesce(ativo,false),ultimo_login
    FROM usuarios ORDER BY id ON CONFLICT(email) DO NOTHING;
  END IF;
  IF to_regclass('public.corp_rondas_usuarios') IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM corp_rondas_usuarios GROUP BY lower(trim(email)) HAVING count(*)>1) THEN
      RAISE EXCEPTION 'E-mails duplicados em corp_rondas_usuarios. Resolva antes de migrar.';
    END IF;
    INSERT INTO platform_users(id,nome,email,senha_hash,ativo,cr,ultimo_login)
    SELECT md5('rondas:' || id::text)::uuid,nome,lower(trim(email)),senha_hash,coalesce(ativo,false),cr::text,ultimo_login
    FROM corp_rondas_usuarios ORDER BY id ON CONFLICT(email) DO NOTHING;
    UPDATE platform_users p SET cr=r.cr::text FROM corp_rondas_usuarios r
    WHERE p.email=lower(trim(r.email)) AND p.cr IS NULL;
  END IF;
END $$;
