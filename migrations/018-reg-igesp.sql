CREATE TABLE igesp_aceites (
  usuario_id uuid NOT NULL REFERENCES platform_users(id),
  versao text NOT NULL,
  hash_termo text NOT NULL,
  assinatura text NOT NULL,
  aceito_em timestamptz NOT NULL DEFAULT now(),
  ip text,
  user_agent text,
  PRIMARY KEY (usuario_id, versao)
);

CREATE TABLE igesp_conferencias (
  id uuid PRIMARY KEY,
  criada_em timestamptz NOT NULL DEFAULT now(),
  usuario_id uuid NOT NULL REFERENCES platform_users(id),
  arquivos jsonb NOT NULL,
  filtros jsonb NOT NULL,
  resumo jsonb NOT NULL,
  arquivada_em timestamptz
);

CREATE TABLE igesp_abas (
  conferencia_id uuid REFERENCES igesp_conferencias(id) NOT NULL,
  aba text NOT NULL,
  dados jsonb NOT NULL,
  PRIMARY KEY (conferencia_id, aba)
);

CREATE TABLE igesp_excecoes (
  lista text NOT NULL CHECK (lista IN ('suspensao', 'fora_gesp', 'manter_gesp')),
  cpf text NOT NULL,
  nome text NOT NULL,
  observacao text NOT NULL,
  usuario_id uuid NOT NULL REFERENCES platform_users(id),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lista, cpf)
);

CREATE TABLE igesp_casos (
  tipo text NOT NULL CHECK (tipo IN ('portal_sem_gesp', 'gesp_sem_portal', 'situacao')),
  cpf text NOT NULL,
  status text NOT NULL DEFAULT 'Pendente' CHECK (status IN ('Pendente', 'Em análise', 'Aguardando aprovação', 'Resolvido', 'Não se aplica')),
  observacao text NOT NULL DEFAULT '',
  proposto text CHECK (proposto IN ('Resolvido', 'Não se aplica')),
  motivo_recusa text,
  validador_id uuid REFERENCES platform_users(id),
  aprovador_id uuid REFERENCES platform_users(id),
  revisao integer NOT NULL DEFAULT 0,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tipo, cpf)
);

CREATE TABLE igesp_conferencia_casos (
  conferencia_id uuid NOT NULL REFERENCES igesp_conferencias(id),
  tipo text NOT NULL,
  cpf text NOT NULL,
  nome text,
  classificacao text,
  PRIMARY KEY (conferencia_id, tipo, cpf),
  FOREIGN KEY (tipo, cpf) REFERENCES igesp_casos(tipo, cpf)
);

CREATE INDEX igesp_conferencia_casos_caso_idx ON igesp_conferencia_casos(tipo, cpf);
CREATE INDEX igesp_casos_aprovacoes_idx ON igesp_casos(atualizado_em) WHERE status = 'Aguardando aprovação';

CREATE TABLE igesp_auditoria (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id uuid NOT NULL REFERENCES platform_users(id),
  acao text NOT NULL,
  alvo text NOT NULL,
  dados jsonb NOT NULL DEFAULT '{}',
  registrado_em timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION igesp_bloquear_alteracao_auditoria() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'O histórico de auditoria do IGESP só aceita novos registros';
END;
$$;

CREATE TRIGGER igesp_auditoria_somente_insercao
BEFORE UPDATE OR DELETE OR TRUNCATE ON igesp_auditoria
FOR EACH STATEMENT EXECUTE FUNCTION igesp_bloquear_alteracao_auditoria();
