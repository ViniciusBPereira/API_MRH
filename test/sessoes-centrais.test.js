import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {PassThrough} from 'node:stream';
import {filaSerial} from '../src/modules/regulatorio/sessao-central.js';
import {salaWhatsApp,iniciarSala,consultarSala,encerrarSala} from '../src/modules/regulatorio/sala-outlook.js';
import {enviarEmailOutlook} from '../src/modules/regulatorio/outlook-web.js';
import {iniciarWhatsAppWeb,enviarWhatsAppWeb,fecharWhatsAppWeb,webPronto} from '../src/modules/regulatorio/whatsapp-web.js';

test('fila mantém ordem e libera o próximo envio após falha',async()=>{
  const fila=filaSerial(),ordem=[];
  await Promise.all([assert.rejects(fila(async()=>{await Promise.resolve();ordem.push(1);throw Error();})),fila(()=>ordem.push(2))]);
  assert.deepEqual(ordem,[1,2]);
});

test('perfis isolados, envio centralizado e bloqueio durante o acesso remoto',async t=>{
  const raiz=await mkdtemp(path.join(tmpdir(),'mrh-'));
  const email=path.join(raiz,'email'),zap=path.join(raiz,'zap');
  Object.assign(process.env,{MRH_SESSOES_COMPARTILHADAS:'true',NC_OUTLOOK_WEB:'true',NC_WHATSAPP_WEB:'true',
    NC_OUTLOOK_PROFILE:email,NC_OUTLOOK_ROOM_URL:'https://login.example.org',NC_OUTLOOK_ACCOUNT:'teste@example.org',
    NC_WHATSAPP_WEB_SESSION:zap,NC_WHATSAPP_ROOM_URL:'https://zap.example.org',NC_WHATSAPP_WEB_NUMBER:'5511999999999'});
  t.after(async()=>{await fecharWhatsAppWeb();await rm(raiz,{recursive:true,force:true});});
  const chamadas=[];
  t.mock.method(http,'request',({socketPath,path:rota},cb)=>{
    const req=new PassThrough();
    req.end=body=>{
      chamadas.push([socketPath,rota,JSON.parse(body)]);
      const res=new PassThrough();
      res.statusCode=200;
      cb(res);
      res.end(JSON.stringify(rota==='/conectar'?{estado:'pronto'}:socketPath.startsWith(zap)?
        {estado:'Enviado pelo WhatsApp Web'}:{estado:'conectado',mensagem:'Outlook confirmou o envio.'}));
    };
    return req;
  });
  await iniciarWhatsAppWeb();
  await iniciarSala('a');
  assert.equal((await consultarSala('b')).estado,'ocupado');
  assert.match(await enviarEmailOutlook('a@example.org','teste','olá'),/pareamento/);
  assert.equal(webPronto(),true);
  await salaWhatsApp.iniciarSala('b');
  assert.equal(webPronto(),false);
  assert.equal(await salaWhatsApp.encerrarSala('a'),false);
  await encerrarSala('a');
  assert.equal(await enviarEmailOutlook('a@example.org','teste','olá'),'Outlook confirmou o envio.');
  await salaWhatsApp.encerrarSala('b');
  assert.equal((await enviarWhatsAppWeb('5511888888888','teste')).estado,'Enviado pelo WhatsApp Web');
  assert.equal(chamadas.length,3);
  assert.equal(chamadas[1][0],path.join(email,'.mrh.sock'));
  assert.equal(chamadas[1][2].remetente,'teste@example.org');
  assert.equal(chamadas[2][0],path.join(zap,'.mrh.sock'));
  assert.equal(chamadas[2][2].numero,'5511999999999');
});
