import http from 'node:http';
import path from 'node:path';

export const compartilhada=()=>process.env.MRH_SESSOES_COMPARTILHADAS==='true';
export function filaSerial(){
  let fim=Promise.resolve();
  return tarefa=>{
    const vez=fim.then(tarefa);
    fim=vez.catch(()=>{});
    return vez;
  };
}

// Somente operações de negócio. O navegador e seus cookies ficam no serviço.
export function solicitar(acao,dados={},perfil=process.env.NC_OUTLOOK_PROFILE){
  return new Promise((resolve,reject)=>{
    const req=http.request({socketPath:path.join(perfil,'.mrh.sock'),method:'POST',path:'/'+acao,
      headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(acao==='smartvc'?600000:['enviar-ssma','rascunho','smartvc-sessao'].includes(acao)?210000:105000)},res=>{
      let body='';
      res.setEncoding('utf8');
      res.on('data',chunk=>body+=chunk);
      res.on('error',reject);
      res.on('end',()=>{
        try{
          if(res.statusCode!==200)throw new Error('Serviço ocupado');
          resolve(JSON.parse(body));
        }catch(e){reject(e);}
      });
    });
    req.on('error',reject);
    req.end(JSON.stringify(dados));
  });
}
export async function outlookCentral(acao,dados={}){
  try{return await solicitar(acao,{...dados,remetente:process.env.NC_OUTLOOK_ACCOUNT?.trim()});}
  catch(e){
    const indisponivel=['ENOENT','ECONNREFUSED','EACCES'].includes(e.code);
    return {estado:indisponivel&&acao==='rascunho'?'parar':'erro',semResposta:!indisponivel,mensagem:indisponivel?'O serviço outlook-login está indisponível. Confira o deploy e o volume compartilhado.':
      acao==='rascunho'?'Sem confirmação do Outlook. Confira os Rascunhos e os Itens Enviados antes de repetir.':
      acao.startsWith('enviar')?'Envio sem confirmação. Confira Itens Enviados antes de repetir.':'Falha ao verificar o Chromium do servidor.'};
  }
}
