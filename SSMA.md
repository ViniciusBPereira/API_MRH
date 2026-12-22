# Segurança do Trabalho

## Ativação no Dokploy

1. Mantenha backup do PostgreSQL. Atualize Backend, Frontend e o Compose outlook-login com as salas de autenticação fechadas, preservando volumes. O Backend tenta aplicar apenas 021-ssma-gerentes quando 020-seguranca já consta em platform_migrations. Em instalação nova ou se houver erro, execute `cd /app && npm run migrate` no Backend. Verifique os logs e a tabela platform_migrations.
2. A migração preserva o formulário, sua chave, os casos, o histórico e os anexos. Remove o contato geral da configuração, desvincula o antigo grupo de líderes e marca os alertas antigos não confirmados como Desativado. Revise esses casos diretamente no painel.
3. Em Administração, conceda Segurança do Trabalho explicitamente, inclusive para administradores. Consulta dá acesso a dados pessoais e anexos. Tratativa permite editar e repetir envios em Revisar. Configuração permite substituir a lista de gerentes, configurar o grupo e administrar o link.
4. Em Segurança do Trabalho → Configurar, carregue uma planilha .xlsx de até 8 MB. Primeira aba, cabeçalhos CR, GERENTE e EMAIL na primeira linha. Use texto para CR, uma linha por código, até 25.000 registros e 4 MB de JSON. A importação confirmada substitui a lista completa. Sem CR cadastrado não é possível concluir um registro. Defina feriados locais, selecione o grupo exclusivo dos técnicos, ative o formulário e os avisos de novas ocorrências, salve e copie o link para distribuir manualmente. Renovar invalida o convite anterior.
5. Verifique MRH_SESSOES_COMPARTILHADAS, NC_WHATSAPP_WEB e NC_OUTLOOK_WEB, as contas conectadas e a URL HTTPS em SSMA_LINK_BASE_URL ou NC_LINK_BASE_URL. Não é preciso ativar as automações de NC. Confira VITE_API_BASE no frontend.

## Conferência

Use dados fictícios, grupo e e-mail de teste autorizados. A liderança se identifica por nome e telefone, pesquisa o CR, escolhe um resultado e envia o relato. Confira protocolo e link privado de acompanhamento de saúde, válido até encerramento. Não compartilhe esse link. Atualizações e mensagens no grupo não disparam novos avisos.

O WhatsApp recebe somente o aviso de nova ocorrência no grupo configurado, com acesso ao caso em /seguranca?caso=UUID#tratativa. O técnico sem sessão passa pelo login ou cadastro e precisa de aprovação. Após a aprovação pode entrar na mesma tela ou reabrir o aviso. O e-mail usa o gerente do CR no momento da comunicação. Trocas de grupo não transferem avisos pendentes. Uma sala aberta pode pausar o envio. Antes de repetir um aviso em Revisar, confira o canal para evitar duplicação. Confirmação de envio não garante leitura. Mantenha contato direto de contingência com o SSMA.

A equipe classifica os casos e seleciona as medidas. O sistema não emite CAT nem envia documentos ao SharePoint. Dados e anexos ficam no PostgreSQL da aplicação. Defina com os responsáveis as regras de retenção e acesso.
