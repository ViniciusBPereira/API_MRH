import {compartilhada,filaSerial,outlookCentral} from './sessao-central.js';
import {urlSala,emPareamento,consultarSala,iniciarSala,encerrarSala} from './sala-outlook.js';
import {access,mkdir,lstat} from 'node:fs/promises';
import path from 'node:path';

const origem='https://outlook.office.com';
const tempo=12000;
const tempoCaixa=25000;
export const outlookAtivo=()=>process.env.NC_OUTLOOK_WEB==='true';
const conta='[id^="mectrl_currentAccount"], [data-testid*="current-account" i]';
const botaoConta='#O365_MainLink_Me, #mectrl_headerPicture, #mectrl_main_trigger, [data-testid*="account-manager" i], [aria-label*="Account manager" i], [title*="Account manager" i], [aria-label*="Gerenciador de contas" i], [title*="Gerenciador de contas" i], [aria-label="Minha conta" i], [aria-label="My account" i]';
const assuntoCampo='input:is([aria-label="Subject" i],[aria-label="Assunto" i],[placeholder="Add a subject" i],[placeholder="Adicionar um assunto" i])';
const corpoCampo='[contenteditable="true"]:is([aria-label^="Message body" i],[aria-label^="Corpo da mensagem" i])';
const paraCampo='[contenteditable="true"]:is([aria-label="To" i],[aria-label="Para" i])';
let ocupado=false;
let conexao;

const loginMicrosoft=host=>host==='login.microsoftonline.com'||host==='login.live.com';
const emailConfigurado=()=>process.env.NC_OUTLOOK_ACCOUNT?.trim();
const perfilConfigurado=()=>process.env.NC_OUTLOOK_PROFILE;
const viewport={width:1280,height:900};

function perfilValido(){
  const remetente=emailConfigurado(),perfil=perfilConfigurado();
  return remetente&&perfil&&path.isAbsolute(perfil);
}

async function abrirChromium(headless){
  const {default:puppeteer}=await import('puppeteer');
  return puppeteer.launch({headless,userDataDir:perfilConfigurado(),defaultViewport:viewport,
    executablePath:process.env.NC_OUTLOOK_CHROMIUM||'/usr/bin/chromium',
      timeout:tempoCaixa,args:['--password-store=basic','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--window-size=1280,900']});
}

function atualizar(atual,estado,mensagem){
  atual.estado=estado;
  atual.mensagem=mensagem;
}

export function estadoOutlook(){
  if(!outlookAtivo())return {ativo:false};
  const estado=conexao?.estado||'desconectado';
  return {ativo:true,...(compartilhada()?{central:true}:{}),estado,mensagem:conexao?.mensagem,permiteSala:Boolean(urlSala())};
}

export async function fecharOutlook(){
  const atual=conexao;
  conexao=null;
  if(!atual)return;
  atual.estado='encerrando';
  await atual.verificador?.close().catch(()=>{});
  await atual.browser?.close().catch(()=>{});
}

export async function consultarOutlook(dono){
  if(!outlookAtivo())return {ativo:false};
  const sala=await consultarSala(dono);
  return sala?{ativo:true,...sala}:estadoOutlook();
}

export async function parearOutlook(dono){
  if(!outlookAtivo()||!perfilValido()||!urlSala())return estadoOutlook();
  if(ocupado||['abrindo','autenticando','mfa','acao_necessaria'].includes(conexao?.estado))return consultarOutlook(dono);
  ocupado=true;
  try{
    await fecharOutlook();
    return {ativo:true,...await iniciarSala(dono)};
  }catch{
    return {...estadoOutlook(),estado:'erro',mensagem:'Não foi possível reservar o perfil. Confira o volume e se o Chromium está aberto.'};
  }finally{ocupado=false;}
}

export async function finalizarPareamento(dono,cancelar){
  if(ocupado)return consultarOutlook(dono);
  ocupado=true;
  try{
    if(!await encerrarSala(dono))return {...await consultarOutlook(dono),mensagem:'Aguarde o encerramento da sala ou confira a sessão do administrador.'};
  }finally{ocupado=false;}
  return cancelar?estadoOutlook():conectarOutlook(dono);
}

const filaEmail=filaSerial();
async function verificarCentral(atual){
  const resposta=await filaEmail(()=>outlookCentral('verificar'));
  if(conexao===atual)atualizar(atual,resposta.estado==='conectado'?'conectado':'erro',resposta.mensagem);
}

export async function conectarOutlook(dono){
  if(!outlookAtivo()||!perfilValido())return {ativo:outlookAtivo(),estado:'erro',mensagem:'Configure a conta e o perfil dedicado do Outlook.'};
  if(ocupado)return {...estadoOutlook(true),mensagem:'Aguarde o envio em andamento para conectar.'};
  if(conexao&&['abrindo','autenticando','mfa','acao_necessaria'].includes(conexao.estado))return estadoOutlook(true);
  // Reserva imediatamente a sessão. Chamadas concorrentes apenas consultam seu estado.
  ocupado=true;
  try{
    if(await emPareamento())return await consultarOutlook(dono);
    await fecharOutlook();
  }finally{ocupado=false;}
  const atual={estado:'abrindo',mensagem:'Abrindo o navegador dedicado do Outlook.'};
  conexao=atual;
  if(compartilhada()){
    atual.trabalho=verificarCentral(atual);
    return estadoOutlook();
  }
  atual.trabalho=(async()=>{
    await mkdir(perfilConfigurado(),{recursive:true,mode:0o700});
    let verificador;
    let motivo='O Chromium não abriu. Confira o executável e as permissões do volume.';
    try{
      if(await lstat(path.join(perfilConfigurado(),'SingletonLock')).catch(e=>{
        if(e.code!=='ENOENT')throw e;
      })){
        motivo='O Chromium ainda mantém um bloqueio no perfil (SingletonLock). Aguarde o encerramento antes de verificar novamente.';
        throw new Error('Perfil ocupado');
      }
      verificador=await abrirChromium(true);
      motivo='O Chromium abriu, mas não foi possível carregar o Outlook. Confira a conexão com a Microsoft.';
      atual.verificador=verificador;
      if(conexao!==atual)return;
      const [pagina]=await verificador.pages();
      await abrirOutlook(pagina,origem+'/mail/0/');
      motivo='O Outlook abriu, mas não foi possível confirmar o remetente configurado.';
      await verificarCaixa(pagina,emailConfigurado());
      if(conexao!==atual)return;
      await pagina.keyboard.press('Escape').catch(()=>{});
      motivo='A caixa foi confirmada, mas o Chromium não encerrou corretamente.';
      await verificador.close();
      verificador=null;
      atualizar(atual,'conectado','Caixa do Outlook conectada.');
      return;
    }catch(e){
      if(e.code==='LOGIN_MICROSOFT')motivo='A Microsoft solicitou login ou MFA ao reabrir o perfil. Entre novamente e escolha manter a sessão, se permitido.';
      else if(e.code==='ORIGEM_INESPERADA')motivo='O navegador foi redirecionado para fora do Outlook. Confira o login corporativo.';
      else if(e.code==='EACCES'||e.code==='EROFS')motivo='O backend não tem acesso de gravação ao perfil do Outlook.';
      else if(e.name==='TimeoutError')motivo='Tempo esgotado ao carregar o Outlook. Tente verificar a sessão salva novamente.';
      else if(e.message?.startsWith('O Outlook abriu, mas a janela'))motivo='O Outlook abriu, mas o editor não carregou para confirmar o remetente.';
    }
    finally{await verificador?.close().catch(()=>{});atual.verificador=null;}
    if(conexao!==atual)return;
    if(process.platform!=='win32'){
      atualizar(atual,'erro',urlSala()?motivo:'Configure NC_OUTLOOK_ROOM_URL e o serviço de login no Dokploy.');
      return;
    }
    atualizar(atual,'autenticando','Conclua o login na janela da Microsoft aberta no computador que executa o backend.');
    atual.browser=await abrirChromium(false);
    if(conexao!==atual){await atual.browser.close();return;}
    [atual.pagina]=await atual.browser.pages();
    await atual.pagina.goto(origem+'/mail/0/',{waitUntil:'domcontentloaded',timeout:tempoCaixa});
  })().catch(()=>{
    if(conexao===atual)atualizar(atual,'erro','Não foi possível abrir o navegador. Confira o executável e se o perfil já está em uso.');
  });
  return estadoOutlook(true);
}

export async function verificarConexaoOutlook(manual=false){
  const atual=conexao;
  const permitidos=manual?['autenticando','mfa','acao_necessaria','conectado']:['autenticando','mfa','conectado'];
  if(!atual||ocupado||atual.verificando||!permitidos.includes(atual.estado))return estadoOutlook(true);
  if(atual.estado==='conectado'&&(!atual.browser||atual.browser.connected))return estadoOutlook(true);
  atual.verificando=true;
  try{
    if(atual.browser&&!atual.browser.connected){
      atualizar(atual,'fechado','A janela do Outlook foi fechada. Clique em conectar para verificar a sessão gravada.');
      return estadoOutlook(true);
    }
    if(!atual.pagina||atual.pagina.isClosed()){
      if(atual.browser)atual.pagina=(await atual.browser.pages()).find(page=>page.url()!=='about:blank');
      return estadoOutlook(true);
    }
    const endereco=new URL(atual.pagina.url());
    if(loginMicrosoft(endereco.hostname)){
      const mfa=await atual.pagina.evaluate(()=>/aprovar (?:a|uma) solicitação|microsoft authenticator|approve (?:a|the) (?:sign|request)|número exibido|enter the code|insira o código/i.test(document.body?.innerText||'')).catch(()=>false);
      atualizar(atual,mfa?'mfa':'autenticando',mfa?
        'Confirme a solicitação no Microsoft Authenticator e aguarde a caixa abrir.':
        'Conclua o login na janela oficial da Microsoft.');
    }else if(endereco.origin===origem||endereco.origin==='https://outlook.cloud.microsoft'){
      try{
        await verificarCaixa(atual.pagina,emailConfigurado(),{mesmaAba:true});
        if(conexao===atual){
          atualizar(atual,'conectado','Caixa do Outlook conectada.');
          if(process.platform==='win32'){
            const sessao=await atual.pagina.createCDPSession().catch(()=>null);
            if(sessao)try{
              const {windowId}=await sessao.send('Browser.getWindowForTarget');
              await sessao.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'minimized'}});
            }catch{ /* A minimização é opcional. */ }finally{await sessao.detach().catch(()=>{});}
          }
        }
      }catch(erro){
        if(conexao===atual&&['autenticando','mfa','acao_necessaria'].includes(atual.estado)){
          const aberta=atual.browser?.connected&&!atual.pagina.isClosed();
          atualizar(atual,aberta?'acao_necessaria':'fechado',aberta?
            erro.message+' Depois, clique em Verificar conexão.':
            'O navegador do Outlook foi fechado. Clique em Conectar Outlook se quiser tentar novamente.');
        }
      }
    }
  }finally{atual.verificando=false;}
  return estadoOutlook(true);
}

// A autenticação silenciosa da Microsoft pode navegar várias vezes após DOMContentLoaded.
export async function abrirOutlook(page,url){
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:tempoCaixa});
  try{
    const pronto=await page.waitForFunction((origens,seletores)=>{
      if(!origens.includes(location.origin))return false;
      return [...document.querySelectorAll(seletores)].some(el=>el.getClientRects().length);
    },{timeout:tempoCaixa},[origem,'https://outlook.cloud.microsoft'],
      [conta,botaoConta,corpoCampo,'[role="main"]','main'].join(','));
    await pronto.dispose();
  }catch(e){
    validarPagina(page);
    if(e.name!=='TimeoutError')throw e;
  }
  validarPagina(page);
}

function validarPagina(page){
  const endereco=new URL(page.url());
  if(endereco.origin===origem||endereco.origin==='https://outlook.cloud.microsoft')return;
  const erro=new Error('Sessão do Outlook precisa de login ou MFA. Verifique a conexão em Administração → Outlook.');
  erro.code=loginMicrosoft(endereco.hostname)?'LOGIN_MICROSOFT':'ORIGEM_INESPERADA';
  throw erro;
}

export async function verificarConta(page,email){
  validarPagina(page);
  const esperada=email.toLowerCase();
  const contaVisivel=(seletor,contaEsperada)=>[...document.querySelectorAll(seletor)].some(el=>el.getClientRects().length&&
    [...(el.innerText||'').split('\n'),el.getAttribute('title')].some(valor=>valor?.trim().toLowerCase()===contaEsperada));
  if(await page.evaluate(contaVisivel,conta,esperada))return;
  const controle=await page.waitForSelector(botaoConta,{visible:true,timeout:4500}).catch(()=>null);
  if(!controle){
    validarPagina(page);
    throw new Error('A página do Outlook abriu, mas o controle da conta não apareceu. Confira avisos ou telas que ainda estejam abertas em Conectar Outlook.');
  }
  validarPagina(page);
  await controle.click();
  const ativa=await page.waitForFunction(contaVisivel,{timeout:6000},conta,esperada).catch(()=>null);
  if(!ativa)throw new Error('Não foi possível confirmar a caixa remetente do Outlook. Confira a conta na sessão de pareamento.');
}

async function clicarRotulo(page,rotulos,{alternancia=[]}={}){
  const control=await page.waitForFunction((nomes,nomesDeAlternancia)=>{
    const seletor='button,[role="button"],[role="tab"],[role="menuitem"],[role="menuitemcheckbox"],[role="checkbox"],input[type="checkbox"],label';
    const normalizar=valor=>String(valor??'').replace(/\s+/g,' ').trim().replace(/:$/,'').toLowerCase();
    return [...document.querySelectorAll(seletor)].find(el=>{
      if(!el.getClientRects().length)return false;
      const associado=el instanceof HTMLLabelElement?el.control:el;
      const podeAlternar=associado?.matches('[role="checkbox"],[role="menuitemcheckbox"],input[type="checkbox"],[aria-checked],[aria-pressed]');
      const nomesDoControle=[el.innerText,el.getAttribute('aria-label'),el.getAttribute('title'),
        associado?.getAttribute('aria-label'),associado?.getAttribute('title'),
        ...Array.from(associado?.labels||[],label=>label.innerText)].map(normalizar);
      return nomesDoControle.some(nome=>nomes.includes(nome)||(podeAlternar&&nomesDeAlternancia.includes(nome)));
    });
  },{timeout:2400},rotulos,alternancia).catch(()=>null);
  try{
    const el=control?.asElement();
    if(!el)return false;
    const marcado=await el.evaluate(alvo=>{
      const controle=alvo instanceof HTMLLabelElement?alvo.control:alvo;
      return controle?.checked===true||controle?.getAttribute('aria-checked')==='true'||
        controle?.getAttribute('aria-pressed')==='true';
    });
    if(!marcado)await el.click();
    return true;
  }finally{await control?.dispose();}
}

async function verificarRemetenteNoEditor(page,remetente){
  validarPagina(page);
  const conferir=(seletorCorpo,email)=>{
    const corpo=[...document.querySelectorAll(seletorCorpo)].find(el=>el.getClientRects().length);
    if(!corpo)return false;
    let area=corpo.parentElement;
    while(area&&!area.querySelector('input:is([aria-label="Subject" i],[aria-label="Assunto" i],[placeholder="Add a subject" i],[placeholder="Adicionar um assunto" i])')){
      area=area.parentElement;
    }
    if(!area||area===document.body)return false;
    return [...area.querySelectorAll('button,input,[role="button"],[role="combobox"],[aria-label],[data-testid]')].some(el=>{
      if(!el.getClientRects().length||corpo.contains(el))return false;
      const rotulos=[el.getAttribute('aria-label'),el.getAttribute('title'),el.innerText,el.getAttribute('data-testid')];
      if(!rotulos.some(valor=>/^(de|from)(?:\s*:|\s*$)|^from[-_](field|label|address)$/i.test(valor?.trim()||'')))return false;
      const pai=el.parentElement;
      const linha=pai?.querySelector('input,[contenteditable="true"]')?null:pai;
      const enderecos=[...rotulos,el.value,linha?.innerText,
        ...Array.from(linha?.querySelectorAll('[title],[aria-label]')||[],n=>
          [n.getAttribute('aria-label'),n.getAttribute('title')].join(' '))]
        .flatMap(valor=>String(valor||'').match(/[^\s<>():,;]+@[^\s<>():,;]+\.[^\s<>():,;]+/gi)||[])
        .map(valor=>valor.toLowerCase());
      return new Set(enderecos).size===1&&enderecos.includes(email);
    });
  };
  const esperado=remetente.toLowerCase();
  if(await page.evaluate(conferir,corpoCampo,esperado))return;
  const mostrar=['mostrar de','exibir de','mostrar campo de','exibir campo de','mostrar o campo de','exibir o campo de','show from'];
  const alternancia={alternancia:['de','from']};
  if(!await clicarRotulo(page,mostrar,alternancia)){
    if(await clicarRotulo(page,['opções','options','mais ações','more actions','mais opções','more options'])){
      await clicarRotulo(page,mostrar,alternancia);
    }
  }
  const correto=await page.waitForFunction(conferir,{timeout:4000},corpoCampo,esperado).catch(()=>null);
  if(!correto)throw new Error('Não foi possível confirmar a caixa remetente. Na janela do Outlook, abra Novo e-mail → Opções → Mostrar De e confira o endereço configurado.');
  await correto.dispose();
}

export async function verificarCaixa(page,remetente,{mesmaAba=false}={}){
  try{await verificarConta(page,remetente);return;}catch{validarPagina(page);}
  const editor=mesmaAba?page:await page.browser().newPage();
  try{
    if(!mesmaAba||!new URL(editor.url()).pathname.includes('/deeplink/compose')){
      await abrirOutlook(editor,origem+'/mail/0/deeplink/compose');
    }
    validarPagina(editor);
    await editor.waitForSelector(corpoCampo,{visible:true,timeout:tempoCaixa});
    await verificarRemetenteNoEditor(editor,remetente);
  }catch(erro){
    validarPagina(editor);
    if(erro.name!=='TimeoutError')throw erro;
    throw new Error('O Outlook abriu, mas a janela de novo e-mail não carregou. Confira se a caixa de entrada está acessível no navegador dedicado.');
  }finally{
    if(!mesmaAba)await editor.close().catch(()=>{});
  }
}

export async function enviarNoNavegador(page,{remetente,destino,assunto,texto}){
  await abrirOutlook(page,origem+'/mail/0/');
  let contaConfirmada=false;
  try{await verificarConta(page,remetente);contaConfirmada=true;}catch{validarPagina(page);}
  const url=new URL('/mail/0/deeplink/compose',new URL(page.url()).origin);
  // O editor pode exibir "+" literalmente em vez de decodificá-lo como espaço.
  url.search='?to='+encodeURIComponent(destino)+'&subject='+encodeURIComponent(assunto);
  await abrirOutlook(page,url.href);
  validarPagina(page);
  const editor=await page.waitForSelector(corpoCampo,{visible:true,timeout:tempo}).catch(()=>null);
  validarPagina(page);
  if(!editor)throw new Error('O editor do Outlook não abriu. Confira a sessão e os avisos da caixa.');
  if(!contaConfirmada)await verificarRemetenteNoEditor(page,remetente);
  await editor.focus();
  await page.keyboard.down('Control');
  await page.keyboard.press('A');
  await page.keyboard.up('Control');
  await page.keyboard.type(texto);
  await page.keyboard.press('Enter');

  const conferir=({assuntoCampo,corpoCampo,paraCampo,destino,assunto,texto})=>{
    const assuntoEl=[...document.querySelectorAll(assuntoCampo)].find(el=>el.value===assunto&&el.getClientRects().length);
    const corpoEl=[...document.querySelectorAll(corpoCampo)].find(el=>el.getClientRects().length);
    const normalizar=txt=>String(txt||'').replace(/\s+/g,' ').trim().toLowerCase();
    if(!assuntoEl)return 'assunto';
    if(!corpoEl||normalizar(corpoEl.innerText)!==normalizar(texto))return 'corpo';
    let formulario=assuntoEl.parentElement;
    while(formulario&&!formulario.contains(corpoEl))formulario=formulario.parentElement;
    const para=formulario?.querySelector(paraCampo);
    const linha=para?.parentElement;
    const expEmail=/[^\s<>(),;]+@[^\s<>(),;]+\.[^\s<>(),;]+/gi;
    // Alguns rótulos repetem o mesmo endereço com o status de presença colado.
    // Remova só a duplicação exata, mantendo qualquer outro endereço para rejeição.
    const extrair=valor=>normalizar(valor)
      .replace(/(?:^|\s)(?:offline|online|ausente|disponível|ocupado)([^\s<>(),;]+@[^\s<>(),;]+\.[^\s<>(),;]+)\s*<\1>/gu,' <$1>')
      .match(expEmail)||[];
    const enderecos=new Set([linha?.innerText,...Array.from(linha?.querySelectorAll('[aria-label],[title]')||[],el=>
      [el.getAttribute('aria-label'),el.getAttribute('title')].join(' '))]
      .flatMap(extrair));
    if(enderecos.size!==1||!enderecos.has(normalizar(destino)))return 'destinatário';
    const copias=[...formulario.querySelectorAll('[contenteditable="true"]:is([aria-label="Cc" i],[aria-label="Bcc" i],[aria-label="Cco" i])')];
    if(copias.some(el=>el.parentElement?.innerText?.trim()||el.parentElement?.querySelector('span._Entity')))return 'cópias';
    // A barra de envio pode ser irmã do formulário dentro da janela de composição.
    for(let area=formulario;area&&area!==document.body;area=area.parentElement){
      const envios=[...area.querySelectorAll('button,[role="button"]')].filter(el=>
        /^(enviar|send)(?:(?:\s+|\s*\()(?:ctrl|alt)[^)]*\)?)?$/i.test((el.getAttribute('aria-label')||el.innerText||'').trim())&&
        !el.disabled&&el.getAttribute('aria-disabled')!=='true'&&el.getClientRects().length);
      if(envios.length)return envios.length===1?envios[0]:'botão Enviar';
    }
    return 'botão Enviar';
  };
  const campos={assuntoCampo,corpoCampo,paraCampo,destino,assunto,texto};
  // A resolução do contato e a habilitação do botão são assíncronas. Só o exame é repetido.
  let botao,envio;
  for(let tentativa=0;tentativa<=16;tentativa++){
    validarPagina(page);
    botao=await page.evaluateHandle(conferir,campos);
    envio=botao.asElement();
    if(envio)break;
    const campo=await botao.jsonValue();
    await botao.dispose();
    if(tentativa===16){
      const erro=new Error('O Outlook não permitiu confirmar '+campo+'. Envio interrompido antes do clique.');
      erro.code='COMPOSICAO_INVALIDA';
      throw erro;
    }
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  validarPagina(page);
  try{
    await envio.click();
    await page.waitForFunction(()=>[...document.querySelectorAll('[role="alert"], [role="status"], [aria-live]')]
      .some(el=>/\b(message sent|mensagem enviada|email enviado|e-mail enviado)\b/i.test(el.innerText||'')),
    {timeout:tempo});
    return 'Outlook confirmou o envio.';
  }catch{
    return 'Envio sem confirmação do Outlook. Confira Itens Enviados antes de repetir.';
  }finally{await botao.dispose().catch(()=>{});}
}

export function enviarEmailOutlook(destino,assunto,texto,formato={}){
  return filaEmail(async()=>{
    if(!compartilhada())return enviarLocal(destino,assunto,texto);
    if(!outlookAtivo()||!perfilValido())return 'Configure a sessão central do Outlook.';
    if(await emPareamento())return 'O Outlook está em pareamento.';
    const result=await outlookCentral('enviar',{destino,assunto,texto,html:formato.html,trechos:formato.trechos});
    if(result.estado==='erro'&&conexao)atualizar(conexao,'erro',result.mensagem);
    return result.mensagem;
  });
}

async function enviarLocal(destino,assunto,texto){
  if(!outlookAtivo())return 'Envio pelo Outlook do servidor desativado.';
  const remetente=emailConfigurado(),perfil=perfilConfigurado();
  if(!perfilValido())return 'Configure NC_OUTLOOK_ACCOUNT e o volume em NC_OUTLOOK_PROFILE.';
  if(ocupado)return 'O navegador do Outlook já está enviando outra cobrança. Aguarde e tente novamente.';
  if(conexao&&['abrindo','autenticando','mfa','acao_necessaria'].includes(conexao.estado))return 'Conclua a conexão do Outlook e confirme o login antes de enviar.';
  ocupado=true;
  let browser,pagina;
  try{
    await mkdir(perfil,{recursive:true,mode:0o700});
    if(conexao?.estado==='conectado'&&conexao.browser?.connected){
      pagina=await conexao.browser.newPage();
      return await enviarNoNavegador(pagina,{remetente,destino,assunto,texto});
    }
    const pareando=await access(path.join(perfil,'.pareando')).then(()=>true,()=>false);
    if(pareando||await emPareamento())return 'O Outlook está em pareamento. Feche o Chromium no servidor antes de enviar.';
    browser=await abrirChromium(true).catch(()=>{
      throw new Error('O Chromium do Outlook não abriu. Confira o binário, a permissão do volume e se o perfil já está em uso.');
    });
    const page=await browser.newPage();
    return await enviarNoNavegador(page,{remetente,destino,assunto,texto});
  }catch(erro){
    if(conexao&&/^Sessão|^A página do Outlook|^Não foi possível confirmar a caixa/.test(erro.message||'')){
      atualizar(conexao,'desconectado',erro.message);
    }
    return erro.message?.startsWith('O Outlook')||erro.message?.startsWith('Não foi possível confirmar')||
      erro.message?.startsWith('A página do Outlook')||erro.message?.startsWith('Sessão')||erro.message?.startsWith('O editor')||
      erro.message?.startsWith('O Chromium')?erro.message:'O navegador do Outlook falhou antes de enviar. Confira a sessão no servidor.';
  }finally{
    try{await pagina?.close().catch(()=>{});await browser?.close().catch(()=>{});}finally{ocupado=false;}
  }
}
