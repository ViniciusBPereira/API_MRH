import fs from 'node:fs/promises';
import {hostname} from 'node:os';
import path from 'node:path';
import {salaWhatsApp} from './sala-outlook.js';
import {compartilhada,solicitar,filaSerial} from './sessao-central.js';
const filaWhatsApp=filaSerial();
let cliente,grupoSSMA;
let estado='desconectado';
let qr;
let iniciando,timer,saindo;

// Somente a ligação privada do Backend pode iniciar uma troca. Consultas de
// estado, listagens e envios nunca alteram a conta em uso.
export async function configurarNumeroWhatsApp(numero,acao){
  if(typeof numero!=='string'||!/^[1-9]\d{9,14}$/.test(numero))return false;
  const anterior=process.env.NC_WHATSAPP_WEB_NUMBER;
  if(anterior===numero)return true;
  if(acao!=='/conectar'&&(anterior||acao!=='/estado'))return false;
  if(anterior){
    await fecharWhatsAppWeb();
    // Se o navegador ainda estiver inicializando, aguarde o encerramento
    // antes de aceitar outra conta, sem manter o socket ocupado indefinidamente.
    if(iniciando){
      let timerEspera;
      try{
        if(!await Promise.race([iniciando.then(()=>true),new Promise(resolve=>{
          timerEspera=setTimeout(()=>resolve(false),10000);
        })]))return false;
      }finally{clearTimeout(timerEspera);}
      await fecharWhatsAppWeb();
    }
  }
  process.env.NC_WHATSAPP_WEB_NUMBER=numero;
  return true;
}
// Os processos de perfis diferentes têm namespaces de PID diferentes.
// Nunca apague um bloqueio de outro contêiner ou force o relançamento.
export async function verificarPerfilWhatsApp(diretorio){
  let alvo;
  try{alvo=await fs.readlink(path.join(diretorio,'session','SingletonLock'));}
  catch(e){if(e.code==='ENOENT')return;throw e;}
  const dono=/^(.+)-([1-9]\d*)$/.exec(alvo);
  if(dono&&dono[1]===hostname()){
    try{process.kill(Number(dono[2]),0);}
    catch(e){if(e.code==='ESRCH')return;throw e;}
  }
  throw Object.assign(new Error('Perfil do WhatsApp ocupado'),{code:'PERFIL_OCUPADO'});
}

function remoto(acao,dados={}){
  const perfil=process.env.NC_WHATSAPP_WEB_SESSION;
  if(!perfil)return Promise.reject(Error('Perfil ausente'));
  return solicitar(acao,{...dados,numero:process.env.NC_WHATSAPP_WEB_NUMBER},perfil);
}
async function sincronizar(acao){
  try{
    const dados=await remoto(acao);
    estado=dados.estado||'erro';qr=dados.qr;
  }catch{estado='erro';qr=null;}
}
function acompanhar(){
  if(timer)return;
  timer=setInterval(()=>sincronizar('estado'),3500);
  timer.unref();
}


export const webAtivo=()=>process.env.NC_WHATSAPP_WEB==='true';
export const webPronto=()=>webAtivo()&&estado==='pronto'&&!salaWhatsApp.aberta();

export function estadoWhatsAppWeb(mostrarQr=false){
  return {ativo:webAtivo(),estado,...(mostrarQr&&estado==='parear'?{qr}:{})};
}

export async function fecharWhatsAppWeb(){
  clearInterval(timer);timer=null;
  const atual=cliente;
  cliente=null;
  qr=null;
  estado='desconectado';
  await saindo;
  if(atual)await atual.destroy().catch(()=>{});
}

export function iniciarWhatsAppWeb(){
  if(compartilhada()&&webAtivo()){
    acompanhar();
    return sincronizar('conectar');
  }
  if(!webAtivo()||iniciando||['iniciando','parear','pronto'].includes(estado))return;
  estado='iniciando';
  iniciando=(async()=>{
    const numero=process.env.NC_WHATSAPP_WEB_NUMBER||'';
    const dataPath=process.env.NC_WHATSAPP_WEB_SESSION;
    if(!/^[1-9]\d{9,14}$/.test(numero)||!dataPath)throw new Error('Configure NC_WHATSAPP_WEB_NUMBER e NC_WHATSAPP_WEB_SESSION.');
    await fecharWhatsAppWeb();
    estado='iniciando';
    if(process.env.MRH_CANAL==='whatsapp')await verificarPerfilWhatsApp(dataPath);
    const {default:{Client,LocalAuth}}=await import('whatsapp-web.js');
    const {default:QRCode}=await import('qrcode');
    const atual=new Client({
      authStrategy:new LocalAuth({dataPath}),
      qrMaxRetries:10,
      webVersionCache:{type:'none'},
      puppeteer:{
        executablePath:process.env.NC_WHATSAPP_WEB_CHROMIUM||'/usr/bin/chromium',
        ...(process.env.MRH_CANAL==='whatsapp'?{handleSIGINT:false,handleSIGTERM:false}:{}),
        headless:process.env.MRH_CANAL!=='whatsapp',defaultViewport:null,pipe:true,args:['--no-sandbox','--disable-dev-shm-usage']
      }
    });
    cliente=atual;
    let versaoQr=0;
    atual.on('message',msg=>{
      const config=grupoSSMA;
      if(cliente!==atual||!config||config.ate<Date.now()||msg.fromMe||msg.from!==config.grupo||
        !msg.id?._serialized||msg.timestamp*1000<config.inicio-2000)return;
      const id=msg.id._serialized;
      if(config.vistas.has(id))return;
      config.vistas.add(id);
      if(config.vistas.size>500)config.vistas.delete(config.vistas.values().next().value);
      void filaWhatsApp(async()=>{
        if(config!==grupoSSMA||config.ate<Date.now()||!webPronto()||await salaWhatsApp.emPareamento())return;
        const envio=await enviarAgora(config.grupo,config.texto);
        if(!envio.mensagemId)console.error('[SSMA] Link do grupo sem confirmação');
      }).catch(()=>console.error('[SSMA] Falha ao responder no grupo'));
    });
    atual.on('qr',async codigo=>{
      if(cliente!==atual)return;
      const versao=++versaoQr;
      estado='parear';qr=null;
      const imagem=await QRCode.toDataURL(codigo,{width:360,margin:4}).catch(()=>null);
      if(cliente===atual&&estado==='parear'&&versao===versaoQr)qr=imagem;
    });
    atual.on('authenticated',()=>{if(cliente===atual){qr=null;estado='iniciando';}});
    atual.on('ready',()=>{
      if(cliente!==atual||saindo)return;
      if(atual.info?.wid?.user!==numero){
        estado='numero-incorreto';
        if(!saindo)saindo=atual.logout().catch(()=>{}).finally(()=>{saindo=null;});
        return;
      }
      qr=null;estado='pronto';
    });
    const desconectar=()=>{
      if(cliente===atual&&estado!=='numero-incorreto'){qr=null;estado='desconectado';}
    };
    atual.on('disconnected',desconectar);
    atual.on('auth_failure',desconectar);
    await atual.initialize();
  })().catch(async error=>{
    const falhou=cliente;
    cliente=null;
    qr=null;estado='erro';
    const metodo=/\b([A-Za-z]+\.[A-Za-z]+) timed out/.exec(error.message||'')?.[1];
    const etapa=falhou?.pupPage?'carregamento da página':'inicialização do Chromium';
    console.error('[WhatsApp Web]',etapa,error.code||error.name,metodo?'tempo esgotado em '+metodo:'');
    if(falhou)await falhou.destroy().catch(()=>{});
  }).finally(()=>{iniciando=null;});
}

export async function gruposWhatsAppWeb(estrito=false){
  function indisponivel(estado){
    if(!estrito)return [];
    const mensagens={
      sala:'Feche a sala do WhatsApp em Administração e atualize os grupos.',
      ocupado:'WhatsApp ocupado. Aguarde alguns segundos e atualize os grupos.',
      iniciando:'O WhatsApp ainda está sincronizando. Atualize os grupos em instantes.',
      'numero-incorreto':'Confira o número autorizado em Administração → WhatsApp.',
      erro:'Não foi possível consultar os grupos no serviço do WhatsApp. Tente atualizar os grupos.'
    };
    throw Object.assign(Error(mensagens[estado]||'Verifique a conexão em Administração → WhatsApp e atualize os grupos.'),{grupos:true});
  }
  if(salaWhatsApp.aberta()||await salaWhatsApp.emPareamento())return indisponivel('sala');
  if(compartilhada()&&webAtivo()){
    for(let tentativa=0;tentativa<3;tentativa++){
      const r=await remoto('grupos').catch(()=>({estado:'erro'}));
      if(Array.isArray(r.grupos))return r.grupos;
      if(r.estado!=='ocupado'||tentativa===2)return indisponivel(r.estado);
      await new Promise(resolve=>setTimeout(resolve,500));
    }
  }
  if(!webPronto()||!cliente)return indisponivel(estado);
  // Liste apenas identificador e nome, sem serializar conversas e últimas mensagens.
  const atual=cliente;
  let grupos;
  try{
    grupos=await atual.pupPage.evaluate(()=>window.require('WAWebCollections').Chat.getModelsArray()
      .filter(c=>c.id?.server==='g.us'&&c.id._serialized&&!c.groupMetadata?.isParentGroup)
      .map(c=>({id:c.id._serialized,nome:c.name||c.formattedTitle||c.groupMetadata?.subject||c.id._serialized})));
  }catch{}
  if(!grupos?.length){
    try{
      const chats=await atual.getChats();
      grupos=chats.filter(c=>c.isGroup&&c.id?._serialized?.endsWith('@g.us')).map(c=>({id:c.id._serialized,nome:c.name||c.id._serialized}));
    }catch{return indisponivel('erro');}
  }
  if(atual!==cliente||!webPronto())return indisponivel('iniciando');
  return grupos.sort((a,b)=>a.nome.localeCompare(b.nome,'pt-BR'));
}

export function enviarWhatsAppWeb(destino,texto){
  return filaWhatsApp(()=>enviarAgora(destino,texto));
}

async function enviarAgora(destino,texto){
  if(!webPronto())return {estado:'WhatsApp desconectado'};
  try{
    if(compartilhada()){
      if(await salaWhatsApp.emPareamento())return {estado:'Feche a sala do WhatsApp antes de enviar.'};
      return await remoto('enviar',{destino,texto});
    }
    const conta=cliente.info?.wid;
    if(conta?.user!==process.env.NC_WHATSAPP_WEB_NUMBER)return {estado:'Número da operação divergente'};
    const chat=/@g\.us$/.test(destino)?destino:
      destino===conta?.user?conta._serialized:(await cliente.getNumberId(destino))?._serialized;
    if(!chat)return {estado:'Número indisponível no WhatsApp'};
    const mensagem=await cliente.sendMessage(chat,texto,{sendSeen:false});
    return mensagem?.id?{estado:'Enviado pelo WhatsApp Web',mensagemId:mensagem.id._serialized}:{estado:'Sem confirmação'};
  }catch{
    return {estado:'Sem confirmação'};
  }
}

export async function configurarGrupoSSMA(grupo,texto){
  if(compartilhada())return remoto('grupo-ssma',{grupo,texto});
  if(!grupo){grupoSSMA=null;return;}
  if(!/^\d+(?:-\d+)?@g\.us$/.test(grupo)||typeof texto!=='string'||texto.length>1500)throw Error();
  if(grupoSSMA?.grupo!==grupo||grupoSSMA.texto!==texto){
    grupoSSMA={grupo,texto,inicio:Date.now(),vistas:new Set()};
  }
  grupoSSMA.ate=Date.now()+45000;
}

export function manterLinkSSMA(grupo,texto,manual=false){
  return filaWhatsApp(async()=>{
    if(!webPronto()||!/^\d+(?:-\d+)?@g\.us$/.test(grupo))return {estado:'WhatsApp indisponível'};
    if(compartilhada())return remoto('link-ssma',{grupo,texto,manual});
    const chat=await cliente.getChatById(grupo);
    if(!chat?.isGroup||chat.id._serialized!==grupo)return {estado:'Grupo indisponível'};
    const ultima=chat.lastMessage;
    if(!manual){
      if(!ultima)return {estado:'Sem histórico'};
      if(ultima.fromMe&&ultima.body?.endsWith(texto))return {estado:'Link em destaque'};
      if(!ultima.timestamp||Date.now()-ultima.timestamp*1000<60000)return {estado:'Aguardando pausa'};
    }
    return enviarAgora(grupo,texto);
  });
}
