# Segurança do Trabalho

## Ativação no Dokploy

1. Com as salas de login fechadas, confira os deploys de Backend, Frontend e do Compose outlook-login (inclui whatsapp-login). As sessões compartilhadas devem estar ligadas e conectadas. Use a URL HTTPS da plataforma em NC_LINK_BASE_URL ou, se necessário, SSMA_LINK_BASE_URL. O frontend usa VITE_API_BASE.
2. Faça o backup do PostgreSQL antes de migrar. No terminal do Backend, execute `cd /app && npm run migrate`. O comando aplica as migrações pendentes, incluindo 020-seguranca. A primeira configuração mantém o formulário e o robô desligados.
3. Em Administração, marque as permissões de Segurança do Trabalho somente para o SSMA. Administradores também exigem concessão explícita. Consulta dá acesso a dados pessoais e anexos. Tratativa permite editar e reenviar alertas. Configuração permite mudar o responsável, o grupo e o link.
4. Em Segurança do Trabalho → Configurar, informe nome, e-mail e WhatsApp com DDI e DDD do responsável geral. Cadastre os feriados locais. Ative o formulário e salve. O link é compartilhável e o cadastro por nome e telefone é autodeclarado. A renovação invalida o link de registro anterior.
5. Crie no WhatsApp um grupo exclusivo de líderes e inclua o número conectado à plataforma. Selecione o grupo no painel e salve. Para a primeira publicação, use Publicar link no grupo. Habilite a resposta automática. Evite outros robôs que respondem a mensagens nesse grupo.

Para comunicar novas ocorrências ao grupo, marque **Avisar o grupo a cada nova ocorrência** e salve. É independente do robô de respostas. O aviso inclui o link do formulário e omite os dados da ocorrência. Uma troca de grupo não transfere avisos anteriores ao novo grupo.

## Conferência

Use dados fictícios e um destinatário e grupo de teste autorizados. Cada envio gera duas notificações privadas reais se a configuração estiver ativa. Confira o protocolo, o link privado para atualizar saúde e a chegada dos avisos nos dois canais. O link privado permite acrescentar atualizações até o encerramento. Não o encaminhe ao grupo.

O robô responde às mensagens recebidas no grupo selecionado. Ignora mensagens próprias e repetidas. Depende da conexão e pode haver atraso. O serviço verifica também a última mensagem disponível periodicamente. Uma sala aberta pode pausar os envios. Em caso de falha, confira o canal diretamente antes de repetir um envio marcado como Revisar. Confirmação de envio não garante leitura. Mantenha o contato direto de contingência com o SSMA.

O painel acompanha a tratativa interna. A classificação e a seleção de medidas cabem à equipe. O sistema não emite CAT nem envia documentos ao SharePoint. Os dados e anexos ficam no PostgreSQL da aplicação. Defina com os responsáveis as regras de retenção e acesso antes de usar dados reais.
