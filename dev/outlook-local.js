// Somente na cópia local: usa o Outlook já conectado neste computador. Cria rascunhos e só envia o e-mail de teste,
// que vai para o endereço digitado na tela. O envio aos gerentes é sempre bloqueado.
import path from 'node:path';
import puppeteer from 'puppeteer';
import {abrirEditor,assuntoCampo,corpoCampo,verificarRemetenteNoEditor} from '../src/modules/regulatorio/outlook-web.js';
import {lerRemetente} from '../src/modules/regulatorio/remetente-outlook.js';
import {criarRascunho} from '../src/modules/regulatorio/rascunho-outlook.js';

// Por padrão, poucos rascunhos e marcados como teste. ASO_OUTLOOK_LOCAL_REAL=true libera a lista toda, com o assunto real.
const real=process.env.ASO_OUTLOOK_LOCAL_REAL==='true';
const maximo=real?300:3,maximoEnvios=9;
let criados=0,enviados=0,conta;

// A conta é lida no campo De do próprio Outlook, sem precisar ser configurada.
async function descobrirConta(page){
  const provisoria='conta@invalida.test';
  await abrirEditor(page,{remetente:provisoria,destino:'',assunto:''});
  await verificarRemetenteNoEditor(page,provisoria).catch(e=>{if(e.code!=='REMETENTE_DIVERGENTE')throw e;});
  const emails=await page.evaluate(lerRemetente,corpoCampo,assuntoCampo);
  if(emails?.length!==1)throw Error('Conta não identificada');
  return emails[0];
}

export async function rascunhoLocal(dados){
  const enviar=dados.modo==='enviar';
  if(enviar&&!(dados.assunto.startsWith('[TESTE] ')&&dados.destino))
    return {estado:'parar',mensagem:'A cópia de teste não envia para os gerentes. Clique em Cancelar o que falta e use a opção de e-mails de teste.'};
  if(enviar&&enviados>=maximoEnvios)return {estado:'parar',mensagem:`A cópia de teste envia no máximo ${maximoEnvios} e-mails. Clique em Cancelar o que falta e abra o site de novo.`};
  if(!enviar&&criados>=maximo)return {estado:'parar',mensagem:`A cópia de teste cria no máximo ${maximo} rascunhos, e eles já foram criados. Clique em Cancelar o que falta.`};
  let browser,page;
  try{
    browser=await puppeteer.launch({headless:false,channel:undefined,defaultViewport:{width:1280,height:850},
      executablePath:process.env.ASO_NAVEGADOR_LOCAL||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      userDataDir:process.env.ASO_OUTLOOK_LOCAL,args:['--no-first-run','--password-store=basic']});
    [page]=await browser.pages();
    conta??=await descobrirConta(page);
    const r=await criarRascunho(page,{...dados,modo:enviar?'enviar':'rascunho',remetente:conta,
      assunto:(real||enviar?'':'[TESTE - NÃO ENVIAR] ')+dados.assunto});
    if(enviar)enviados++;else criados++;
    if(process.env.ASO_FOTOS)await page.screenshot({path:path.join(process.env.ASO_FOTOS,'rascunho'+criados+'.png')});
    return r;
  }catch(e){
    console.error('[ASOs] Outlook local:',e.code||e.name,e.message);
    if(process.env.ASO_FOTOS)await page?.screenshot({path:path.join(process.env.ASO_FOTOS,'rascunho-erro.png')}).catch(()=>{});
    if(e.code==='LOGIN_MICROSOFT')return {estado:'parar',mensagem:'A sessão do Outlook deste computador expirou. Entre de novo.'};
    return {estado:'erro',semResposta:enviar,mensagem:'O Outlook deste computador não concluiu o e-mail. Confira os Rascunhos e os Itens Enviados.'};
  }finally{await browser?.close().catch(()=>{});}
}
