import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';

const scope='https://outlook.office.com/SMTP.Send';
const caminho='/regulatorio/oauth-microsoft';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function erroMicrosoft(codigo,descricao){
  const aad=String(descricao??'').match(/\bAADSTS\d+\b/)?.[0];
  return new Error('A Microsoft recusou o OAuth ('+(aad||codigo||'sem código')+'). Confira o aplicativo, o consentimento e as políticas do Grupo GPS.');
}

export async function autorizarMicrosoftSmtp({tenant,client,usuario,mostrar,solicitar=fetch}){
  if(!uuid.test(tenant)||!uuid.test(client))throw new Error('Informe os GUIDs do tenant e do aplicativo do Microsoft Entra.');
  const endpoint='https://login.microsoftonline.com/'+tenant+'/oauth2/v2.0';
  const verifier=randomBytes(32).toString('base64url');
  const challenge=createHash('sha256').update(verifier).digest('base64url');
  const state=randomBytes(32).toString('base64url');
  const server=createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const host='localhost:'+server.address().port;
  const redirect='http://'+host+caminho;
  const url=new URL(endpoint+'/authorize');
  url.search=new URLSearchParams({client_id:client,response_type:'code',response_mode:'form_post',scope,state,
    redirect_uri:redirect,code_challenge:challenge,code_challenge_method:'S256',login_hint:usuario,prompt:'select_account'});
  let timeout;
  try{
    const codigo=await new Promise((resolve,reject)=>{
      let recebido=false;
      timeout=setTimeout(()=>reject(new Error('O login da Microsoft expirou. Execute o comando novamente.')),5*60*1000);
      server.on('request',async(req,res)=>{
        res.setHeader('Cache-Control','no-store');
        res.setHeader('Content-Type','text/plain; charset=utf-8');
        if(req.method!=='POST'||req.headers.host!==host||req.url!==caminho||recebido){
          res.statusCode=404;res.end('Endereço inválido.');return;
        }
        const partes=[];
        let tamanho=0;
        try{
          for await(const parte of req){
            tamanho+=parte.length;
            if(tamanho>16384){res.statusCode=413;res.end();return;}
            partes.push(parte);
          }
        }catch{return;}
        const resposta=new URLSearchParams(Buffer.concat(partes).toString('utf8'));
        if(recebido||resposta.get('state')!==state){
          res.statusCode=400;res.end('Sessão de autorização inválida.');return;
        }
        recebido=true;
        const codigo=resposta.get('code');
        if(!codigo){
          res.statusCode=400;res.end('A autorização não foi concluída. Veja o terminal.');
          reject(erroMicrosoft(resposta.get('error'),resposta.get('error_description')));return;
        }
        res.end('Código recebido. Volte ao terminal para acompanhar o envio.');
        resolve(codigo);
      });
      mostrar(url.href);
    });
    const resposta=await solicitar(endpoint+'/token',{
      method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:client,
        code:codigo,redirect_uri:redirect,code_verifier:verifier,scope}),
      redirect:'error',signal:AbortSignal.timeout(20000)
    });
    const token=await resposta.json();
    if(!resposta.ok||typeof token.access_token!=='string'||!token.access_token||
      !Number.isFinite(Number(token.expires_in))||Number(token.expires_in)<=0){
      throw erroMicrosoft(token.error,token.error_description);
    }
    return {accessToken:token.access_token,expires:Date.now()+Number(token.expires_in)*1000};
  }finally{
    clearTimeout(timeout);
    server.close();
    server.closeAllConnections();
  }
}
