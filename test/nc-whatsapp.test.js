import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import wweb from 'whatsapp-web.js';
import {setTimeout as esperar} from 'node:timers/promises';
import {gruposWhatsAppWeb,configurarGrupoSSMA,configurarNumeroWhatsApp,iniciarWhatsAppWeb,estadoWhatsAppWeb,fecharWhatsAppWeb,enviarWhatsAppWeb} from '../src/modules/regulatorio/whatsapp-web.js';

test('QR exclusivo do admin, número autorizado e envio via Chromium em segundo plano',async t=>{
  const numero='5511000000000';
  process.env.NC_WHATSAPP_WEB='true';
  process.env.NC_WHATSAPP_WEB_SESSION='test-session';
  process.env.NC_WHATSAPP_WEB_NUMBER=numero;
  let cliente;
  const original=wweb.Client;
  t.after(async()=>{await fecharWhatsAppWeb();wweb.Client=original;});
  wweb.Client=class extends EventEmitter{
    constructor(options){super();this.options=options;cliente=this;}
    async initialize(){this.emit('qr','codigo-de-teste');}
    async destroy(){this.fechou=true;}
    async logout(){this.logoutChamado=true;}
    async sendMessage(id,body){return {id:{_serialized:id+'-'+body}};}
  };
  iniciarWhatsAppWeb();
  for(let i=0;i<100&&!estadoWhatsAppWeb(true).qr;i++)await esperar(20);
  assert.match(estadoWhatsAppWeb(true).qr,/^data:image\/png/);
  assert.equal(estadoWhatsAppWeb().qr,undefined);
  assert.equal(cliente.options.puppeteer.headless,true);
  cliente.info={wid:{user:'5511111111111'}};
  cliente.emit('ready');
  assert.equal(cliente.logoutChamado,true);
  assert.equal((await enviarWhatsAppWeb(numero,'teste')).estado,'WhatsApp desconectado');
  iniciarWhatsAppWeb();
  for(let i=0;i<100&&!estadoWhatsAppWeb(true).qr;i++)await esperar(20);
  cliente.emit('authenticated');
  assert.equal(estadoWhatsAppWeb(true).qr,undefined);
  cliente.info={wid:{user:numero,_serialized:'conta'}};
  cliente.emit('ready');
  assert.equal((await enviarWhatsAppWeb(numero,'teste')).mensagemId,'conta-teste');
  cliente.getChats=async()=>[{isGroup:true,id:{_serialized:'123@g.us'},name:'Grupo teste'},{isGroup:false}];
  assert.deepEqual(await gruposWhatsAppWeb(true),[{id:'123@g.us',nome:'Grupo teste'}]);
  cliente.getChats=async()=>{throw Error('falha');};
  await assert.rejects(gruposWhatsAppWeb(true),/consultar os grupos/);
  cliente.pupPage={evaluate:async()=>[{id:'456@g.us',nome:'Grupo novo'}]};
  assert.deepEqual(await gruposWhatsAppWeb(true),[{id:'456@g.us',nome:'Grupo novo'}]);
  const grupo='123@g.us',mensagens=[];
  const send=cliente.sendMessage;
  cliente.sendMessage=async(...args)=>{mensagens.push(args.slice(0,2));return send(...args);};
  await configurarGrupoSSMA(grupo,'link');
  const msg={from:grupo,id:{_serialized:'1'},timestamp:Date.now()/1000};
  cliente.emit('message',{...msg,fromMe:true});
  cliente.emit('message',{...msg,from:'456@g.us'});
  cliente.emit('message',msg);
  cliente.emit('message',msg);
  for(let i=0;i<50&&!mensagens.length;i++)await esperar(10);
  await configurarGrupoSSMA('','');
  assert.deepEqual(mensagens,[[grupo,'link']]);
  cliente.sendMessage=send;
  const outro='5511222222222';
  assert.equal(await configurarNumeroWhatsApp(outro,'/estado'),false);
  assert.equal(await configurarNumeroWhatsApp(outro,'/enviar'),false);
  assert.equal(await configurarNumeroWhatsApp('','/conectar'),false);
  assert.equal(estadoWhatsAppWeb().estado,'pronto');
  const antigo=cliente;
  assert.equal(await configurarNumeroWhatsApp(outro,'/conectar'),true);
  assert.equal(antigo.fechou,true);
  assert.equal(estadoWhatsAppWeb().estado,'desconectado');
  iniciarWhatsAppWeb();
  for(let i=0;i<100&&!estadoWhatsAppWeb(true).qr;i++)await esperar(20);
  assert.ok(estadoWhatsAppWeb(true).qr);
  antigo.emit('ready');
  assert.equal(estadoWhatsAppWeb().estado,'parear');
  cliente.info={wid:{user:outro,_serialized:'novo'}};
  cliente.emit('ready');
  assert.equal((await enviarWhatsAppWeb(outro,'teste')).mensagemId,'novo-teste');
  cliente.emit('disconnected');
  assert.equal(estadoWhatsAppWeb().estado,'desconectado');
});

test('um perfil bloqueado impede relançamento e preserva o link do Chromium',async t=>{
  const {verificarPerfilWhatsApp}=await import('../src/modules/regulatorio/whatsapp-web.js');
  const {default:fs}=await import('node:fs/promises');
  const {hostname}=await import('node:os');
  let link='outro-container-19';
  t.mock.method(fs,'readlink',async()=>link);
  await assert.rejects(verificarPerfilWhatsApp('/perfil'),{code:'PERFIL_OCUPADO'});
  link=hostname()+'-'+process.pid;
  await assert.rejects(verificarPerfilWhatsApp('/perfil'),{code:'PERFIL_OCUPADO'});
});
