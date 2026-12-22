# RH • Entrevistas de desligamento

## Ativar

1. Atualize Backend e Frontend no Dokploy. A API tenta executar apenas a migração 022-rh na inicialização do RH. Em caso de erro, confira o log e aplique as pendências com `cd /app && npm run migrate` após o backup. Preserve NC_LINK_BASE_URL com a origem HTTPS pública da plataforma.
2. Em Administração, conceda acesso a RH explicitamente, inclusive para administradores. Consulta permite ver nomes, matrículas, contratos, motivos administrativos e situação. Operar permite emitir e invalidar links. Sincronizar permite atualizar a base. Respostas permite ler entrevistas identificadas e indicadores. A permissão é para a base RH inteira. Filtros não delimitam acesso.
3. No Dokploy, abra Backend → Environment e adicione RH_PORTAL_USUARIO e RH_PORTAL_SENHA. Use uma conta dedicada com leitura de Rescisões Encerradas limitada aos contratos do RH. Salve e faça o redeploy do Backend. Nunca use o prefixo VITE_ para credenciais. No painel https://projetosqualidade.site/rh, escolha Sincronizar MRHs, selecione as datas e clique em Sincronizar pelo servidor. Cada consulta abre uma sessão temporária de Chromium, com intervalo mínimo de um minuto entre inícios por processo. A conta precisa conseguir entrar sem intervenção e a rede do servidor deve alcançar o Portal.

## Operação

A sincronização é manual e exclusiva pelo servidor. O Chromium aguarda a carga da página após o login e procura o menu Gestão de Pessoas → MRH → Rescisão → Res Encerradas. Se a árvore não estiver disponível, tenta a consulta direta com a mesma sessão. A importação usa DS_ID como identificador, preserva respostas e não apaga registros omitidos de uma nova consulta. O período do painel considera DS_ULTIMO_DIA_TRABALHO_EFETIVO, com alternativa DS_ULT_DIA_TRAB e TR_ULTIMO_DIA_TRAB. O campo Encerrada é inconsistente no exemplo e a origem esperada é a consulta de encerradas. A partir do último dia efetivo a entrevista já está disponível. Datas futuras ficam fora da taxa de participação. Falecimento, exclusão sinalizada e tipos cancelados não geram convite.

Em Acompanhamento, localize o colaborador, confirme a matrícula e clique em Link e QR. Mostre apenas à pessoa correta. O link permite uma resposta por MRH, permanece válido por 30 dias e pode ser invalidado. Antes de expirar, uma nova consulta mostra o mesmo QR. O envio encerra o convite. A entrevista é identificada e salva na plataforma, sem gravação no Microsoft Forms. Não há disparos de WhatsApp.

O formulário usa o vínculo da MRH no lugar da pergunta de CPF. A equipe pode consultar as respostas e os indicadores de motivo, melhorias, liderança, treinamento, retorno e indicação. O acompanhamento é atualizado a cada 30 segundos. A taxa divide as respondidas pelas respondidas mais pendentes. O filtro Situação modifica a tabela e mantém a base dos cartões e dos indicadores.

## Verificar

Se a sincronização falhar, registre a etapa, a página e o erro mostrados no painel. HTTP 403 indica que o Portal negou o acesso. Uma tela HTML ou o retorno ao login pode indicar uma etapa adicional na sessão. Se o Portal informar total zero e devolver registros, o servidor consulta a próxima página. Se as duas primeiras páginas tiverem total zero e forem idênticas nos campos importados, considera que o Portal devolveu a lista inteira e processa uma única cópia. Confira a quantidade com o Portal na primeira execução. Repetição parcial ou divergência de um total positivo interrompe o lote. Não compartilhe cookies ou credenciais.

Em homologação, confira o número de MRHs de um período curto com o Portal. Verifique o último dia, a filial e a matrícula. Use somente uma MRH fictícia no teste de envio. Confira a mudança de Pendente para Respondida, a recusa de segunda resposta e a preservação dos dados após nova sincronização. Não use dados pessoais em logs, capturas de teste ou no repositório.
