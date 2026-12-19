# Conexões da Tratativa NC no Dokploy

O painel inicia uma janela temporária de Chromium em um serviço [n.eko com WebRTC](https://neko.m1k1o.net/docs/v3/installation). A Microsoft autentica o usuário nesse navegador Linux. A API volta a abrir o mesmo perfil em segundo plano para enviar cobranças. O WhatsApp usa seu próprio Chromium com QR Code. A imagem padrão dispensa VNC e o fluxo de Outlook dispensa um aplicativo próprio no Entra ID.

## Preparar os volumes

Use apenas uma réplica da API e uma do serviço de login no mesmo host Docker. Evite sobreposição durante atualizações. Mantenha os volumes existentes e confirme os nomes reais no Dokploy. Não recrie um volume que já contém sessão.

| Serviço | Caminho | Conteúdo |
| --- | --- | --- |
| API | /app/outlook-session | Perfil persistente do Outlook NC |
| outlook-login | /perfil | Exatamente o mesmo volume Docker do Outlook NC |
| API | /app/whatsapp-session | Perfil separado do WhatsApp |

O usuário de UID 1000 precisa ler e gravar nos dois volumes. Restrinja acesso e backups. Os perfis permitem agir nas contas autenticadas. Não monte a pasta inteira da API, o socket do Docker ou o diretório do WhatsApp no serviço de login. Mantenha versões compatíveis do Chromium nos dois contêineres.

## Criar o serviço de login

1. No Dokploy, crie um serviço Compose a partir do repositório API_MRH com arquivo `deploy/outlook/compose.yaml`. O contexto de build é a pasta `deploy/outlook`. Defina somente as variáveis abaixo no Compose.
2. Configure um subdomínio HTTPS exclusivo para o serviço `outlook-login`, porta interna 8080, com suporte a WebSocket. Restrinja o acesso ao administrador por rede privada, VPN ou controle de acesso do proxy. Não publique 8080 diretamente. Restrinja as portas UDP 56000 a 56010 aos endereços autorizados, se possível. O exemplo pressupõe IPv4 roteável e tráfego UDP permitido. Redes corporativas restritas podem exigir TURN.
3. A sala só responde durante o pareamento. Fora desse período, o proxy poderá retornar 502. Não configure reinício com base em uma sondagem HTTP permanente. Mantenha o serviço isolado das redes de banco de dados e de administração da VPS.

```dotenv
OUTLOOK_IP_PUBLICO=<IPv4 público da VPS>
OUTLOOK_VOLUME=<nome exato do volume Docker do Outlook NC da API>
```

## API e frontend

Acrescente na **API** a URL da sala criada, usando somente a origem HTTPS. O endereço abaixo é ilustrativo.

```dotenv
NC_OUTLOOK_ROOM_URL=https://login-nc.example.com
```

Mantenha NC_OUTLOOK_WEB=true, NC_OUTLOOK_PROFILE=/app/outlook-session, NC_OUTLOOK_ACCOUNT com o remetente autorizado e NC_OUTLOOK_OPERATOR_EMAIL com o e-mail do administrador responsável. Preserve NC_WHATSAPP_WEB=true, NC_WHATSAPP_WEB_SESSION=/app/whatsapp-session e NC_WHATSAPP_WEB_NUMBER com DDI, DDD e número, somente dígitos. O frontend mantém VITE_API_BASE=https://api-info.xyz/api.

## Conectar e conferir

1. Em **Administração → Outlook**, primeiro use **Verificar sessão salva**. Se precisar autenticar, selecione **Iniciar login no servidor**. Aguarde a sala ficar pronta. A chave é exclusiva da sessão que iniciou o processo.
2. Abra a sala em outra aba. Use o nome Operador e a chave temporária do painel para entrar no n.eko. Assuma o controle do Chromium. Verifique que o endereço no Chromium é da Microsoft ou do provedor de identidade da empresa. Digite a senha corporativa somente ali. Faça o MFA e escolha manter a sessão iniciada se permitido.
3. A sala transmite o navegador inteiro, inclusive a caixa depois do login. Não compartilhe a chave. Assim que a caixa abrir, volte ao painel original e clique em **Finalizar e verificar conta**. A API aguarda o Chromium fechar e verifica o remetente no perfil salvo. O envio fica bloqueado durante o pareamento. Fechar a aba não encerra a sala. Use **Fechar janela** para cancelar. O limite é de dez minutos. Fechar a sala não revoga o login da Microsoft.
4. Em **Administração → WhatsApp**, clique em **Conectar WhatsApp** caso necessário. No celular do número autorizado, abra **Aparelhos conectados → Conectar um aparelho** e leia o QR Code. Aguarde a confirmação. Para revogar, desconecte o aparelho no celular.
5. Em uma auditoria de teste, escolha **Enviar pelo painel** e informe somente destinatários autorizados. Confira recebimento e Itens Enviados antes de repetir qualquer envio sem confirmação. Reinicie a API e confira novamente os dois canais.

Se a sala não iniciar, confira o volume compartilhado, UID, logs dos serviços e rede. Não remova arquivos de bloqueio com o Chromium ativo. Se a empresa exigir dispositivo gerenciado ou proibir sessão persistente, solicite orientação à TI. A sessão pode expirar e exigir novo login. Alterações nas páginas do Outlook e WhatsApp Web também podem exigir manutenção.

O envio é disparado pela ação de cobrança. Os agendamentos continuam como configurados. NC_EMAIL_AUTO=false, NC_WHATSAPP_AUTO=false e IGESP_EMAIL_MODO=desligado preservam o cenário informado. O IGESP tem conta e perfil independentes. O pareamento legado do IGESP requer a opção de build descrita em OUTLOOK-IGESP.md.
