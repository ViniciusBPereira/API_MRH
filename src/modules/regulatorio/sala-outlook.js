import {compartilhada} from './sessao-central.js';
import {mkdir,readFile,writeFile,rm,lstat} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {setTimeout as aguardar} from 'node:timers/promises';

function criarSala(diretorio,endereco){
  const arquivo=nome=>path.join(diretorio(),nome);
  let sala;

  function urlSala(){
    try{
      const url=new URL(endereco());
      if(url.protocol==='https:'&&!url.username&&!url.password&&url.href===url.origin+'/')return url.href;
    }catch{ /* URL não configurada */ }
  }

  async function existe(nome){
    try{await lstat(arquivo(nome));return true;}
    catch(e){if(e.code==='ENOENT')return false;throw e;}
  }

  async function emPareamento(){
    return Boolean(sala)||await existe('.nc-sala')||await existe('.nc-ativa');
  }

  async function consultarSala(dono){
    const atual=sala;
    if(!atual)return null;
    if(sala.dono!==dono)return {estado:'ocupado',mensagem:'Outra sessão de administrador está usando a sala.'};
    const ativa=await readFile(arquivo('.nc-ativa'),'utf8').catch(()=>'');
    const pronta=ativa.trim()===atual.id&&await existe('.nc-pronta');
    if(atual!==sala)return null;
    return {estado:'pareando',expira:sala.expira,
      mensagem:pronta?'Abra o Chromium do servidor e volte aqui para concluir.':
        'Aguardando o serviço de login. Se demorar, confira o contêiner e o volume compartilhado.',
      ...(pronta?{url:sala.url,chave:sala.chave}:{})};
  }

  async function iniciarSala(dono){
    const url=urlSala();
    if(!url||!dono)throw new Error('Configuração da sala inválida.');
    if(sala)return consultarSala(dono);
    const perfil=diretorio();
    await mkdir(perfil,{recursive:true,mode:0o700});
    if(await emPareamento()||(!compartilhada()&&await existe('SingletonLock')))throw new Error('Perfil ocupado.');
    const id=randomBytes(16).toString('hex'),chave=randomBytes(24).toString('hex');
    const expira=Date.now()+600000;
    await writeFile(arquivo('.nc-sala'),[id,Math.floor(expira/1000),chave].join(' ')+'\n',{flag:'wx',mode:0o600});
    sala={dono,id,chave,url,expira};
    sala.timer=setTimeout(()=>encerrarSala(dono).catch(()=>{}),600000);
    sala.timer.unref();
    return consultarSala(dono);
  }

  async function encerrarSala(dono){
    if(sala&&sala.dono!==dono)return false;
    if(!sala)return true;
    const atual=sala;
    await rm(arquivo('.nc-sala'),{force:true});
    clearTimeout(atual.timer);
    for(let i=0;i<120&&await existe('.nc-ativa');i++)await aguardar(250);
    if(sala===atual)sala=null;
    return !await existe('.nc-ativa');
  }

  // Após reiniciar a única réplica da API, invalida a sala anterior.
  async function invalidarSala(){
    if(!urlSala()||!path.isAbsolute(diretorio()||''))return;
    await rm(arquivo('.nc-sala'),{force:true});
  }
  return {aberta:()=>Boolean(sala),urlSala,emPareamento,consultarSala,iniciarSala,encerrarSala,invalidarSala};
}
export const {urlSala,emPareamento,consultarSala,iniciarSala,encerrarSala,invalidarSala}=
  criarSala(()=>process.env.NC_OUTLOOK_PROFILE,()=>process.env.NC_OUTLOOK_ROOM_URL);
export const salaWhatsApp=criarSala(()=>process.env.NC_WHATSAPP_WEB_SESSION,()=>process.env.NC_WHATSAPP_ROOM_URL);
