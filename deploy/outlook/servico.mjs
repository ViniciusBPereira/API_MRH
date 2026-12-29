import {configurarNumeroWhatsApp,iniciarWhatsAppWeb,fecharWhatsAppWeb,estadoWhatsAppWeb,enviarWhatsAppWeb,gruposWhatsAppWeb} from './regulatorio/whatsapp-web.js';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {readFile,rm,writeFile,chmod} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {setTimeout as esperar} from 'node:timers/promises';
import {once} from 'node:events';
import puppeteer from 'puppeteer';
import {diagnosticarPara,verificarCaixa,enviarNoNavegador,abrirOutlook} from './regulatorio/outlook-web.js';
import {criarRascunho} from './regulatorio/rascunho-outlook.js';
import {entrarComSessao,exportarSmartVC,urlSmartVC} from './asos/smartvc-navegador.js';
import {enviarNaPagina} from './igesp/outlook.js';

const perfil='/perfil',socket=perfil+'/.mrh.sock',inicio='https://outlook.office.com/mail/0/';
const whatsapp=process.env.MRH_CANAL==='whatsapp';
if(whatsapp){
  process.env.NC_WHATSAPP_WEB='true';
  process.env.NC_WHATSAPP_WEB_SESSION=perfil;
}
let iniciado=false,browser,principal,sala,abaSmartVC,exportando=false,etapaSmartVC=0,ocupado=false,encerrando=false;
const endereco=/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
process.umask(0o077);
const apagar=nome=>rm(perfil+'/'+nome,{force:true});
async function navegador(){
  if(!browser?.connected){
    browser=await puppeteer.launch({executablePath:'/usr/bin/chromium',userDataDir:perfil,pipe:true,
      headless:false,defaultViewport:null,handleSIGINT:false,handleSIGTERM:false,
      args:['--no-sandbox','--disable-dev-shm-usage','--no-first-run','--password-store=basic','--start-maximized']});
    [principal]=await browser.pages();
  }
  if(!principal||principal.isClosed())principal=await browser.newPage();
  return principal;
}
async function pedido(){
  try{
    const [id,fim,chave]=(await readFile(perfil+'/.nc-sala','utf8')).trim().split(' ');
    const restante=Number(fim)*1000-Date.now();
    if(/^[a-f0-9]{32}$/.test(id)&&/^[a-f0-9]{48}$/.test(chave)&&restante>0&&restante<=610000)return {id,chave};
  }catch(e){if(e.code!=='ENOENT')throw e;}
}
async function fecharSala(){
  const atual=sala;
  if(atual){
    atual.proc.kill('SIGTERM');
    await Promise.race([atual.fim,esperar(3500)]);
    if(atual.proc.exitCode===null&&!atual.proc.signalCode)atual.proc.kill('SIGKILL');
    await atual.fim;
  }
  await abaSmartVC?.close().catch(()=>{});
  abaSmartVC=null;
  await apagar('.nc-pronta');
  await apagar('.nc-ativa');
  sala=null;
}
async function acompanhar(){
  if(encerrando)return;
  let etapa='pedido';
  try{
    const p=await pedido();
    if(sala&&(sala.id!==p?.id||sala.terminou))await fecharSala();
    if(p&&!sala&&!ocupado&&!encerrando){
      ocupado=true;
      try{
        if(!whatsapp){
          etapa='iniciar Chromium e obter aba';
          const page=await navegador();
          // O login do SmartVC usado pelos ASOs fica no mesmo perfil, na segunda aba da sala.
          abaSmartVC=await browser.newPage().catch(()=>null);
          await abaSmartVC?.goto(urlSmartVC,{waitUntil:'domcontentloaded',timeout:20000}).catch(()=>{});
          etapa='ativar aba';
          await page.bringToFront();
          await page.goto(inicio,{waitUntil:'domcontentloaded',timeout:20000}).catch(()=>{});
        }
        if(encerrando||(await pedido())?.id!==p.id)return;
        etapa='iniciar sala';
        await writeFile(perfil+'/.nc-ativa',p.id,{flag:'wx'});
        const proc=spawn('/usr/bin/neko',['serve','--server.static','/var/www'],{stdio:'ignore',
          env:{...process.env,NEKO_MEMBER_MULTIUSER_USER_PASSWORD:p.chave,
            NEKO_MEMBER_MULTIUSER_ADMIN_PASSWORD:randomBytes(32).toString('hex')}});
        const atual={proc,id:p.id};
        sala=atual;
        atual.fim=once(proc,'close').catch(()=>{}).then(()=>{atual.terminou=true;});
      }finally{ocupado=false;}
    }
    if(sala&&!sala.pronta){
      const ok=await fetch('http://127.0.0.1:8080/health',{signal:AbortSignal.timeout(1200)}).then(r=>r.ok,()=>false);
      if(ok&&sala&&!encerrando){await writeFile(perfil+'/.nc-pronta','',{flag:'wx'});sala.pronta=true;}
    }
  }catch(e){console.error('[sala]',etapa,e.code||e.name);}
  finally{if(!encerrando)setTimeout(acompanhar,800);}
}

// O socket privado não fornece URLs arbitrárias, cookies, comandos de teclado ou DevTools.
async function executar(acao,dados){
  const {remetente,destino,assunto,texto}=dados;
  if(whatsapp){
    if(!/^[1-9]\d{9,14}$/.test(dados.numero))return {estado:'erro'};
    if(process.env.NC_WHATSAPP_WEB_NUMBER!==dados.numero&&(sala||await pedido()))return {estado:'numero-incorreto'};
    if(!await configurarNumeroWhatsApp(dados.numero,acao))return {estado:'numero-incorreto'};
    if(acao==='/conectar'||(acao==='/estado'&&!iniciado)){
      iniciado=true;
      iniciarWhatsAppWeb();
    }
    if(['/estado','/conectar'].includes(acao))return estadoWhatsAppWeb(true);
    if(acao==='/grupos'){
      if(sala||await pedido())return {estado:'sala'};
      const {estado}=estadoWhatsAppWeb();
      if(estado!=='pronto')return {estado};
      return {grupos:await gruposWhatsAppWeb(true)};
    }
    if(acao==='/enviar'&&typeof texto==='string'&&typeof destino==='string'){
      if(sala||await pedido())return {estado:'Feche a sala do WhatsApp antes de enviar.'};
      return enviarWhatsAppWeb(destino,texto);
    }
    throw Error();
  }
  if(!remetente||!['/enviar','/enviar-ssma','/rascunho','/verificar','/diagnosticar'].includes(acao))throw Error();
  if(sala||await pedido())return {estado:'ocupado',mensagem:'O Outlook está em pareamento.'};
  const ssma=acao==='/enviar-ssma';
  if(ssma&&(!dados.pdf||dados.html))throw Object.assign(Error(),{code:'ANEXO_SSMA'});
  const base=await navegador();
  if(acao==='/verificar'){
    const local=new URL(base.url());
    if(!['https://outlook.office.com','https://outlook.cloud.microsoft'].includes(local.origin)||!local.pathname.startsWith('/mail/')){
      await abrirOutlook(base,inicio);
    }
    await verificarCaixa(base,remetente,{mesmaAba:true});
    return {estado:'conectado',mensagem:'Caixa do Outlook conectada.'};
  }
  if(acao==='/diagnosticar'){
    const page=await browser.newPage();
    try{
      const amostras=await diagnosticarPara(page,remetente);
      for(const amostra of amostras)console.info('[outlook-para]',JSON.stringify(amostra));
      return {estado:'diagnostico',mensagem:'Diagnóstico concluído. Nenhum envio solicitado.',amostras};
    }finally{await page.close().catch(()=>{});}
  }
  if(acao==='/rascunho'){
    if((destino&&!endereco.test(destino))||!dados.nome||!assunto||!texto)throw Error();
    const page=await browser.newPage();
    try{return await criarRascunho(page,dados);}
    finally{await page.close().catch(()=>{});}
  }
  if(!endereco.test(destino)||!assunto||!texto)throw Error();
  const page=await browser.newPage();
  try{
    const mensagem=dados.html?await enviarNaPagina(page,remetente,dados):
      await enviarNoNavegador(page,{remetente,destino,assunto,texto,pdf:ssma?dados.pdf:undefined});
    return {estado:mensagem==='Outlook confirmou o envio.'?'conectado':'incerto',mensagem};
  }finally{await page.close().catch(()=>{});}
}
// Roda em uma aba própria, sem segurar a fila de e-mails.
async function buscarSmartVC(){
  if(sala||await pedido())return {estado:'erro',mensagem:'A sala de login está aberta. Finalize o login e tente de novo.'};
  if(exportando)return {estado:'erro',mensagem:'Já existe uma busca em andamento.'};
  exportando=true;
  etapaSmartVC=0;
  let page;
  try{
    await navegador();
    page=await browser.newPage();
    return {estado:'ok',...await exportarSmartVC(page,etapa=>{etapaSmartVC=etapa;})};
  }catch(e){
    console.error('[smartvc]',e.code||e.name);
    return {estado:'erro',mensagem:e.code==='LOGIN_SMARTVC'?
      'O SmartVC pediu login. Entre no SmartVC no seu computador e envie o arquivo em "Login do SmartVC", nesta página.':
      e.code==='SMARTVC'?e.message:'A busca no SmartVC falhou. Tente de novo.'};
  }finally{exportando=false;await page?.close().catch(()=>{});}
}
// O login é feito por uma pessoa em outro computador. Aqui só chega a sessão pronta, que não é registrada.
async function receberSessaoSmartVC(itens){
  if(sala||await pedido())return {estado:'erro',mensagem:'A sala de login está aberta. Feche a sala e tente de novo.'};
  if(exportando)return {estado:'erro',mensagem:'Há uma busca em andamento. Espere terminar e tente de novo.'};
  exportando=true;
  let page;
  try{
    await navegador();
    page=await browser.newPage();
    await entrarComSessao(page,itens);
    return {estado:'ok'};
  }catch(e){
    console.error('[smartvc] login:',e.code||e.name);
    return {estado:'erro',mensagem:e.code==='LOGIN_SMARTVC'?'O SmartVC não aceitou este login no servidor. O login anterior foi mantido.':
      'Não foi possível abrir o SmartVC no servidor. Tente de novo.'};
  }finally{exportando=false;await page?.close().catch(()=>{});}
}
const server=http.createServer(async(req,res)=>{
  const responder=valor=>res.end(JSON.stringify(valor));
  if(whatsapp&&ocupado&&req.url==='/estado'){req.resume();return responder(estadoWhatsAppWeb(true));}
  if(!whatsapp&&req.url==='/smartvc-etapa'){req.resume();return responder({etapa:etapaSmartVC});}
  if(!whatsapp&&req.url==='/smartvc'&&req.method==='POST'&&!encerrando&&!ocupado){
    req.resume();
    return responder(await buscarSmartVC());
  }
  if(!whatsapp&&req.url==='/smartvc-sessao'&&req.method==='POST'&&!encerrando&&!ocupado){
    try{
      let corpo='';
      req.setEncoding('utf8');
      for await(const parte of req){corpo+=parte;if(corpo.length>1000000)throw Error();}
      return responder(await receberSessaoSmartVC(JSON.parse(corpo).itens));
    }catch{return responder({estado:'erro',mensagem:'O login recebido é inválido.'});}
  }
  // Aguarda a operação atual, sem repetir a solicitação de envio.
  if(!whatsapp&&['/enviar-ssma','/rascunho'].includes(req.url)&&req.method==='POST'){
    const limite=Date.now()+30000;
    while(ocupado&&!encerrando&&!req.destroyed&&Date.now()<limite)await esperar(200);
    if(req.destroyed)return;
  }
  if(ocupado||encerrando||req.method!=='POST')return responder({estado:'ocupado',mensagem:'Aguarde o Chromium terminar a operação.'});
  ocupado=true;
  try{
    let corpo='';
    req.setEncoding('utf8');
    for await(const parte of req){corpo+=parte;if(corpo.length>4000000)throw Error();}
    responder(await executar(req.url,JSON.parse(corpo)));
  }catch(e){
    console.error('[sessao]',e.code||e.name);
    if(e.code==='COMPOSICAO_INVALIDA'&&e.diagnostico)console.info('[outlook-para]',JSON.stringify(e.diagnostico));
    const falha=req.url==='/rascunho'?'parar':'erro';
    if(whatsapp)return responder({estado:req.url==='/enviar'?'Sem confirmação':'erro'});
    if(req.url==='/rascunho'&&!['REMETENTE_DIVERGENTE','REMETENTE_AUSENTE','LOGIN_MICROSOFT'].includes(e.code))
      return responder({estado:'erro',mensagem:e.code==='ANEXO'?'O Outlook não confirmou a planilha em anexo. Confira os Rascunhos.':
        e.code==='RASCUNHO'?'O Outlook não confirmou que salvou o rascunho. Confira os Rascunhos.':
        'Falha ao preparar o rascunho. Confira os Rascunhos antes de tentar de novo.'});
    if(e.code==='REMETENTE_DIVERGENTE')return responder({estado:falha,mensagem:'O campo De mostra uma conta diferente da configurada ou mais de um endereço. Confira NC_OUTLOOK_ACCOUNT.'});
    if(e.code==='REMETENTE_AUSENTE')return responder({estado:falha,mensagem:'O endereço do remetente não apareceu. No Outlook, abra Novo e-mail → Opções → Mostrar De e confira se o endereço está visível.'});
    if(e.code==='COMPOSICAO_INVALIDA')return responder({estado:'bloqueado',mensagem:e.message});
    if(e.code==='ANEXO_SSMA')return responder({estado:'bloqueado',mensagem:'O Outlook não confirmou o anexo PDF. E-mail não enviado.'});
    if(['/enviar','/enviar-ssma'].includes(req.url)&&e.name==='Error'&&!e.code){
      return responder({estado:'bloqueado',mensagem:e.message.startsWith('O editor do Outlook')?
        'O editor do Outlook não abriu. Verifique os avisos na caixa de entrada.':
        e.message.startsWith('Não foi possível confirmar a caixa')?
          'Confira a conta remetente em Novo e-mail → Opções → Mostrar De.':
          'Falha ao preparar a mensagem no Outlook. Confira os rascunhos antes de repetir.'});
    }
    responder({estado:falha,mensagem:e.code==='LOGIN_MICROSOFT'?'A Microsoft solicitou login ou MFA. Abra o login no servidor.':
      e.name==='TimeoutError'?'O Outlook demorou para responder. Verifique a sessão.':
      'Não foi possível confirmar o Outlook ou o remetente. Verifique a conta no navegador do servidor.'});
  }finally{ocupado=false;}
});
await fecharSala();
await apagar('.mrh.sock');
server.listen(socket);
await once(server,'listening');
await chmod(socket,0o600);
void acompanhar();
async function parar(){
  if(encerrando)return;
  encerrando=true;
  server.close();
  await fecharSala();
  if(whatsapp)await fecharWhatsAppWeb();
  await browser?.close().catch(()=>{});
  process.exit(0);
}
process.on('SIGINT',parar);
process.on('SIGTERM',parar);
