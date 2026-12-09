import {autorizarMicrosoftSmtp} from './microsoft-smtp-oauth.js';
import {enviarEmail} from '../src/modules/regulatorio/smtp.js';

try{
  const usuario=process.env.NC_SMTP_USER||'';
  if(!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(usuario))throw new Error('Informe o e-mail corporativo completo.');
  const oauth=await autorizarMicrosoftSmtp({usuario,tenant:process.env.NC_MS_TENANT,client:process.env.NC_MS_CLIENT,
    mostrar:url=>console.log('Abra o endereço abaixo e entre com '+usuario+':\n'+url)});
  const resultado=await enviarEmail(usuario,'Teste OAuth Microsoft 365 · Tratativa NC',
    'Mensagem de teste do envio pelo Microsoft 365. Nenhuma auditoria foi cobrada.',{oauth,usuario});
  console.log(resultado);
  if(resultado!=='Aceito pelo servidor de e-mail.')process.exitCode=1;
}catch(erro){
  console.error('Teste interrompido:',erro.message);
  process.exitCode=1;
}
