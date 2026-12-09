import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import nodemailer from 'nodemailer';
import {autorizarMicrosoftSmtp} from '../scripts/microsoft-smtp-oauth.js';
import {enviarEmail} from '../src/modules/regulatorio/smtp.js';

test('OAuth SMTP valida o estado e troca o código com o verificador PKCE',async()=>{
  const tenant=randomUUID(),client=randomUUID(),usuario='teste@example.test';
  let parametros,callbacks;
  const token=await autorizarMicrosoftSmtp({tenant,client,usuario,
    mostrar:endereco=>{
      parametros=new URL(endereco).searchParams;
      const retorno=new URL(parametros.get('redirect_uri'));
      const host=retorno.host;
      retorno.hostname='127.0.0.1';
      const postar=state=>new Promise((resolve,reject)=>{
        const dados=new URLSearchParams({state,code:'codigo-de-teste'}).toString();
        const requisicao=request(retorno,{method:'POST',headers:{Host:host,'Content-Length':Buffer.byteLength(dados)}},
          resposta=>{resposta.resume();resposta.on('end',()=>resolve(resposta.statusCode));});
        requisicao.on('error',reject);
        requisicao.end(dados);
      });
      callbacks=(async()=>{
        assert.equal(await postar('estado-incorreto'),400);
        assert.equal(await postar(parametros.get('state')),200);
      })();
    },
    solicitar:async(endereco,{body,method})=>{
      assert.equal(endereco,'https://login.microsoftonline.com/'+tenant+'/oauth2/v2.0/token');
      assert.equal(method,'POST');
      assert.equal(body.get('client_id'),client);
      assert.equal(body.get('scope'),'https://outlook.office.com/SMTP.Send');
      assert.equal(body.get('code'),'codigo-de-teste');
      assert.equal(parametros.get('login_hint'),usuario);
      assert.equal(parametros.get('code_challenge_method'),'S256');
      assert.equal(parametros.get('code_challenge'),createHash('sha256').update(body.get('code_verifier')).digest('base64url'));
      await callbacks;
      return Response.json({access_token:'token-ficticio',expires_in:3600});
    }
  });
  assert.equal(token.accessToken,'token-ficticio');
  assert.ok(token.expires>Date.now());
});

test('o teste envia para a caixa de teste por XOAUTH2 e STARTTLS',async t=>{
  const usuario='teste@example.test';
  const oauth={accessToken:'token-ficticio',expires:Date.now()+10000};
  const transporte=t.mock.method(nodemailer,'createTransport',opcoes=>{
    assert.equal(opcoes.host,'smtp.office365.com');
    assert.equal(opcoes.port,587);
    assert.equal(opcoes.requireTLS,true);
    assert.deepEqual(opcoes.auth,{type:'OAuth2',user:usuario,...oauth});
    return {sendMail:async email=>{
      assert.equal(email.from,usuario);
      assert.equal(email.to,usuario);
      return {accepted:[usuario]};
    }};
  });
  assert.equal(await enviarEmail(usuario,'Teste','Mensagem',{oauth,usuario}),'Aceito pelo servidor de e-mail.');
  assert.equal(transporte.mock.callCount(),1);
});
