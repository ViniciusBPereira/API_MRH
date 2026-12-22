# Outlook e WhatsApp compartilhados no MRH

O Compose existente outlook-login passa a executar dois serviços. Cada serviço mantém seu Chromium e o volume da respectiva conta. A sala n.eko dá controle remoto do navegador por até dez minutos. Fechar a sala pelo painel mantém o navegador em execução. O WhatsApp envia pelo cliente WhatsApp Web dentro do Chromium. O Outlook preenche o editor e aciona Enviar.

## 1. Hostinger

Em projetosqualidade.site → DNS / Nameservers, mantenha os registros atuais. Acrescente um A com nome whatsapp-nc, valor 147.93.71.126 e TTL 300, se esse ainda for o IPv4 da VPS. O registro login-nc continua atendendo o Outlook. No firewall da VPS mantenha UDP 56000–56010 e libere UDP 56011–56021 para o WebRTC do WhatsApp. Restrinja aos IPs da operação quando possível. A porta 8080 é interna.

## 2. Dokploy → mrh_api → production → outlook-login

Feche as salas pelo painel e aguarde o fim dos envios. Use o Compose existente, no mesmo servidor da API. Mantenha uma réplica de cada serviço. Em General confira API_MRH, main, ./deploy/outlook/compose.yaml e Watch Paths deploy/outlook/**. Quando mudar código dos módulos de envio fora desse caminho, faça também o redeploy do Compose.

Em Environment confira os nomes reais dos volumes Docker montados no Backend. Preserve os valores já funcionais do Outlook. Com os nomes das capturas, o bloco fica assim

```dotenv
OUTLOOK_IP_PUBLICO=147.93.71.126
OUTLOOK_VOLUME=qualidade-outlook-session
WHATSAPP_VOLUME=qualidade-whatsapp-session
```

Salve e faça Deploy. Antes de iniciar as sessões, aplique o passo 3 para que o Backend antigo libere os perfis. Em Domains mantenha outlook-login → login-nc.projetosqualidade.site e adicione whatsapp-login → whatsapp-nc.projetosqualidade.site. Nos dois, use Path /, Internal Path /, Strip Path desligado, Container Port 8080, HTTPS ligado e Let's Encrypt. Se faltar o segundo serviço, atualize a lista após o deploy. Faça Redeploy após salvar os domínios. Fora da janela temporária o serviço web da sala fica fechado.

## 3. Backend → Environment

Edite apenas as chaves abaixo. Não apague as outras variáveis nem duplique linhas.

```dotenv
MRH_SESSOES_COMPARTILHADAS=true
NC_OUTLOOK_ROOM_URL=https://login-nc.projetosqualidade.site
NC_WHATSAPP_ROOM_URL=https://whatsapp-nc.projetosqualidade.site
NC_OUTLOOK_WEB=true
NC_OUTLOOK_PROFILE=/app/outlook-session
NC_WHATSAPP_WEB=true
NC_WHATSAPP_WEB_SESSION=/app/whatsapp-session
IGESP_EMAIL_MODO=desligado
NC_EMAIL_AUTO=false
NC_WHATSAPP_AUTO=false
```

Qualquer administrador ativo pode configurar o Outlook, independentemente do e-mail pessoal. NC_OUTLOOK_OPERATOR_EMAIL deixou de ser necessário. Mantenha NC_OUTLOOK_ACCOUNT e NC_WHATSAPP_WEB_NUMBER com os valores atuais. Use o número com DDI e DDD, só dígitos. Preserve os volumes atuais, inclusive o antigo do IGESP. Salve e faça Redeploy no Backend. O Frontend continua com VITE_API_BASE=https://api-info.xyz/api e precisa do build atualizado. Nunca coloque segredos no frontend. Em mudanças de versão, aguarde o fim dos deploys antes de usar as salas.

## 4. Verificação em Administração

1. Em Outlook, use Iniciar login no servidor. Entre na sala como Operador com a chave temporária. Confira o endereço da Microsoft, autentique-se e conclua o MFA se solicitado. Com a caixa aberta, volte ao painel e escolha Finalizar e verificar conta. Aguarde a confirmação do remetente.
2. Em WhatsApp, use Abrir sala do WhatsApp → Entrar no n.eko. Leia o QR com o celular da operação se solicitado. Também é possível ler o QR direto no painel. Aguarde a conexão e escolha Fechar sala e liberar envios.
3. Depois de fechar cada sala, use Enviar teste para mim e confirme. Este teste envia uma mensagem real para a própria conta configurada. Confira Itens Enviados e a caixa de entrada ou a conversa consigo mesmo. Em caso de dúvida, confira o histórico antes de repetir.
4. No GESP, somente um gestor pode usar Enviar pelo Outlook da plataforma. O botão envia para a lista da conferência e pede confirmação. O disparo após importação continua desligado. Evite usar o GESP como teste.

## Automações

NC, cobranças, links de auditoria, avisos configurados, GESP e check-in de Eventos usam os canais compartilhados nas ações integradas. Uma rotina externa que abre seu próprio navegador ou usa SMTP precisa ser adaptada. O executor autorizado deve chamar POST /api/automation-agent/runs/{id}/mensagens com sua autenticação Bearer existente, durante a execução ativa. Não distribua o token do executor aos scripts. Exemplo de corpo para e-mail

```json
{
  "instance_id": "<UUID da instância ativa>",
  "pedido": "<UUID único da mensagem>",
  "canal": "email",
  "destino": "destinatario@example.org",
  "assunto": "Resumo da execução",
  "texto": "Execução concluída."
}
```

Para WhatsApp, use canal whatsapp e destino com DDI em dígitos, sem assunto. Guarde o pedido por mensagem e execução. Um pedido já registrado retorna 409, impedindo novo disparo. Em falha ou timeout, verifique o resultado antes de repetir. A fila de cada canal é em memória. Evite deploys durante envios.

## Se algo falhar

A Microsoft ainda pode pedir login ou MFA por expiração, reinício ou política da empresa. O WhatsApp também pode revogar o vínculo. Não exclua os perfis nem remova bloqueios com o Chromium em execução. Para conferir a comunicação, no terminal do Backend use

```sh
ls -l /app/outlook-session/.mrh.sock /app/whatsapp-session/.mrh.sock
```

Os dois arquivos devem ser sockets disponíveis para o usuário da API (UID 1000). Se faltarem, confira os dois contêineres, os nomes dos volumes externos e o servidor. Para consultar os registros de cada serviço, em seu terminal use `tail -n 40 /var/log/neko/chromium.log`. O acesso à sala dá controle da conta. Nunca exponha o perfil, o socket, chaves, QR ou portas de depuração. Se a sala ficar acessível após encerrar, pare o Compose e verifique os registros.

Para reverter, pare o Compose, restaure as versões anteriores do Backend e do Compose e retire MRH_SESSOES_COMPARTILHADAS do Backend antes de reiniciar. Preserve os volumes.
