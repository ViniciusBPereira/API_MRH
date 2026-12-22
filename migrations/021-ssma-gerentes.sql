CREATE TABLE ssma_gerentes (
  cr text PRIMARY KEY, gerente text NOT NULL, email text NOT NULL
);
-- Não entregar avisos legados ao novo grupo ou ao contato geral.
ALTER TABLE ssma_alertas ADD COLUMN destino text;
UPDATE ssma_alertas SET estado='Desativado', detalhe='Configuração anterior ao cadastro de gerentes'
 WHERE estado IN ('Pendente','Em envio','Revisar');
UPDATE ssma_config SET dados=(dados - 'nome' - 'email' - 'telefone' - 'robo')
  || '{"grupo":"","avisarGrupo":false}'::jsonb, atualizado=now() WHERE id=1;
