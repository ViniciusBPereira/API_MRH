import nodemailer from 'nodemailer';

export async function enviarEmail(destino,assunto,texto,{oauth,usuario,html}={}){
  const host=oauth?'smtp.office365.com':process.env.NC_SMTP_HOST;
  const from=oauth?usuario:process.env.NC_SMTP_FROM;
  if(!host||!from)return 'E-mail do Regulatório ainda não configurado.';
  const port=oauth?587:Number(process.env.NC_SMTP_PORT||587);
  const user=process.env.NC_SMTP_USER;
  const auth=oauth?{type:'OAuth2',user:usuario,...oauth}:
    user?{user,pass:process.env.NC_SMTP_PASS}:undefined;
  const mail=nodemailer.createTransport({host,port,secure:port===465,requireTLS:port!==465,
    auth,connectionTimeout:10000,socketTimeout:20000});
  try{
    const entrega=await mail.sendMail({from,to:destino,subject:assunto,text:texto,...(html?{html}:{})});
    return entrega.accepted.length?'Aceito pelo servidor de e-mail.':'O servidor de e-mail recusou o destinatário.';
  }catch(erro){
    if(erro.code==='EAUTH'){
      return oauth?'O Exchange Online recusou o login OAuth. Confirme com o TI o SMTP AUTH na caixa e a permissão delegada SMTP.Send.':
        'O SMTP recusou a autenticação. Confira a conta e a senha de aplicativo.';
    }
    if(['ETIMEDOUT','ECONNECTION','ESOCKET','EDNS'].includes(erro.code)){
      return 'Não foi possível conectar ao SMTP. Confira o servidor, a porta e a conexão.';
    }
    if(erro.code==='EENVELOPE')return 'O SMTP recusou o remetente ou o destinatário.';
    return 'Falha no envio por e-mail. Confira a configuração SMTP e o destinatário.';
  }
}
