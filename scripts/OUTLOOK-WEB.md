# Outlook Web no backend

O envio é iniciado no painel por um colaborador com permissão de cobrança. O backend abre um navegador próprio com o perfil dedicado, confere a conta e os campos da mensagem e aciona Enviar. Se o Outlook pedir autenticação, repita o pareamento com login e MFA. Se o painel informar envio sem confirmação, consulte Itens Enviados antes de repetir.

## Dokploy

Monte um volume persistente em `/app/outlook-session` no backend. Use uma réplica do backend para manter o perfil disponível à mesma instância. Configure o ambiente.

```dotenv
NC_OUTLOOK_WEB=true
NC_OUTLOOK_PROFILE=/app/outlook-session
NC_OUTLOOK_ACCOUNT=seu-email-autorizado@gpssa.com.br
NC_OUTLOOK_OPERATOR_EMAIL=seu-login-de-administrador-na-plataforma
```

O perfil contém a sessão corporativa. Restrinja o acesso ao volume aos operadores autorizados do backend. NC_OUTLOOK_OPERATOR_EMAIL identifica quem pode abrir **Administração → Outlook**. Em produção, se ficar vazio, a conta definida em NC_OUTLOOK_ACCOUNT precisa ser o login de administrador. O ambiente local usa admin@local.test por padrão.

Após implantar a imagem, consulte o ID do contêiner na VPS por SSH.

```sh
docker ps --filter name=mrhapi-backend --format '{{.ID}} {{.Names}}'
```

Se o volume novo estiver sem permissão de escrita, ajuste o dono na VPS, usando o ID do contêiner.

```sh
backend=COLE_O_ID_DO_CONTAINER
docker exec -u 0 "$backend" chown node:node /app/outlook-session
```

Em **Administração → Outlook**, entre com o login de administrador configurado e clique em **Conectar Outlook**. O backend reutiliza um perfil válido. Se precisar de login, a aba inicia o navegador remoto e mostra a senha temporária do VNC.

Em um terminal SSH na VPS, com o `socat` do host disponível, encaminhe o VNC do contêiner para o loopback da VPS. Mantenha o terminal aberto durante o pareamento.

```sh
backend=COLE_O_ID_DO_CONTAINER
socat TCP-LISTEN:5901,bind=127.0.0.1,reuseaddr,fork "EXEC:docker exec -i $backend socat STDIO TCP:127.0.0.1:5901"
```

No computador do operador, abra o túnel e conecte o cliente VNC ao endereço `127.0.0.1:5901`, usando a senha temporária.

```powershell
ssh -N -L 5901:127.0.0.1:5901 USUARIO@ENDERECO_DA_VPS
```

Faça login na conta configurada e confirme o MFA se solicitado. Quando o painel mostrar **Outlook conectado**, feche o cliente VNC e encerre o túnel SSH. O navegador dedicado permanece no servidor para enviar as cobranças.

Em **Regulatório → Tratativa NC**, escolha uma auditoria pendente, informe seu próprio endereço como primeiro teste e selecione **Enviar pelo painel**. Confira a caixa de entrada e Itens Enviados.

## Teste local no Windows

Na raiz do projeto, com a VPN conectada para sincronizar o GPSVISTA, execute:

```powershell
powershell.exe -ExecutionPolicy Bypass -File .\backend\scripts\iniciar-outlook-local.ps1
```

Em **Administração → Outlook**, clique em **Conectar Outlook**. Se o perfil precisar de login, a janela oficial da Microsoft vai abrir. Conclua o login e aguarde o painel indicar **Outlook conectado**. A janela é minimizada após a verificação.
