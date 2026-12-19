# E-mails do IGESP pelo Outlook Web

O pareamento legado do IGESP exige uma imagem construída com o argumento `IGESP_LEGACY_DESKTOP=true`. A imagem padrão não instala VNC. A Tratativa NC usa configuração independente.

Quando uma conferência do IGESP termina, o backend envia a visão geral a cada usuário ativo com acesso ao IGESP (Regulatório com `view` + `gesp`). O envio do IGESP é **independente da Tratativa NC**: conta, perfil do navegador, variáveis e pareamento próprios. Nada aqui altera `NC_OUTLOOK_*` nem a tela Administração → Outlook.

## Variáveis (Dokploy → backend)

```dotenv
IGESP_EMAIL_MODO=desligado              # mantenha desligado até o pareamento; depois: outlook-web
IGESP_OUTLOOK_ACCOUNT=inovacao1@gpssa.com.br
IGESP_OUTLOOK_PROFILE=/app/igesp-outlook-session
IGESP_LINK_BASE_URL=https://ENDERECO-DO-FRONTEND   # botão "Abrir pendências no IGESP"
# IGESP_OUTLOOK_CHROMIUM=/usr/bin/chromium        # padrão
```

Sem `IGESP_EMAIL_MODO`, o servidor **não envia** (modo desligado). Monte um volume persistente em `/app/igesp-outlook-session` para a sessão sobreviver a novos deploys.

## Pareamento (uma vez, e de novo se a sessão expirar)

1. Na VPS, descubra o contêiner: `docker ps --filter name=mrhapi-backend --format '{{.ID}} {{.Names}}'`
2. Se o volume novo estiver sem permissão: `docker exec -u 0 "$backend" chown node:node /app/igesp-outlook-session`
3. Abra o navegador do pareamento (deixe este terminal aberto):
   `docker exec -it "$backend" sh scripts/parear-outlook-igesp.sh` → anote a senha temporária do VNC.
4. Em outro terminal na VPS, encaminhe a porta 5902 do contêiner:
   `socat TCP-LISTEN:5902,bind=127.0.0.1,reuseaddr,fork "EXEC:docker exec -i $backend socat STDIO TCP:127.0.0.1:5902"`
5. No seu computador: `ssh -N -L 5902:127.0.0.1:5902 USUARIO@ENDERECO_DA_VPS` e conecte o cliente VNC em `127.0.0.1:5902`.
6. Entre com a conta do IGESP, marque **Continuar conectado** e faça o MFA. Ao ver a caixa de entrada, feche o Chromium; o script termina sozinho. Encerre o túnel e o socat.
7. Confira sem enviar nada: `docker exec "$backend" node scripts/verificar-outlook-igesp.mjs` → deve dizer “os e-mails do IGESP sairão de …”.
8. Troque `IGESP_EMAIL_MODO` para `outlook-web` e reimplante.

A porta 5902 é usada para não conflitar com o pareamento da NC (5901).

## Acompanhamento

Regulatório → IGESP → **Notificações** mostra quem recebe, o modo atual e o resultado de cada envio. Se um envio aparecer “sem confirmação”, confira os Itens Enviados da conta antes de usar **Reenviar e-mails**. Se a sessão expirar, todos os destinatários daquela conferência ficam com a mensagem “sessão … expirou”: refaça o pareamento e reenvie.
