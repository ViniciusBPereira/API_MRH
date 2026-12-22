import {gerarPdf} from './relatorio.js';
import {randomBytes} from 'node:crypto';
import pool from '../../config/db.js';
import {webPronto,enviarWhatsAppWeb} from '../regulatorio/whatsapp-web.js';
import {outlookAtivo,enviarEmailOutlook} from '../regulatorio/outlook-web.js';
import {compartilhada} from '../regulatorio/sessao-central.js';
import {emPareamento,salaWhatsApp} from '../regulatorio/sala-outlook.js';

export function site(){
  const url=new URL(process.env.SSMA_LINK_BASE_URL||process.env.NC_LINK_BASE_URL||'http://localhost:5173');
  if(process.env.NODE_ENV==='production'&&url.protocol!=='https:')throw Error('Configure a URL HTTPS');
  return url.origin;
}
export const link=c=>site()+'/comunicar-acidente#'+c.chave;
export async function entregar(canal,config,enviar,db=pool,render=gerarPdf){
  const coletivo=canal==='grupo';
  if(!coletivo&&canal!=='email')return;
  const {rows:[job]}=await db.query(`UPDATE ssma_alertas SET estado='Em envio',tentativas=tentativas+1,atualizado=now()
    WHERE (acidente,canal)=(SELECT acidente,canal FROM ssma_alertas WHERE estado='Pendente' AND canal=$1
    ORDER BY atualizado,acidente LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING acidente,destino`,[canal]);
  if(!job)return;
  const {destino}=job;
  const {rows:[caso]}=await db.query(`SELECT protocolo,ocorrido,criado,dados,
    EXISTS(SELECT 1 FROM ssma_anexos WHERE acidente=$1 AND tipo='Foto do local') AS foto
    FROM ssma_acidentes WHERE id=$1`,[job.acidente]);
  const {cr,local,gerente,obito,grupoAviso}=caso.dados;
  const hora=new Date(caso.ocorrido).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
  const assunto='SSMA • Acidente/Ocorrência #'+caso.protocolo+' • CR '+cr;
  const texto=coletivo?[
    (obito==='Sim'?'URGENTE • ':'')+assunto,
    'Data e hora da ocorrência: '+hora+' (Brasília)',
    'Local: '+local,
    'Status inicial: Recebido • Aguardando análise do SSMA',
    'Abrir tratativa no painel restrito:',
    site()+'/seguranca?caso='+job.acidente+'#tratativa'
  ].join('\n'):[
    'Olá, '+gerente+'.','',
    'Foi registrada a ocorrência #'+caso.protocolo+' no contrato CR '+cr+' (ocorrência em '+hora+', horário de Brasília).',
    'A equipe de SSMA recebeu a comunicação e está cuidando da tratativa.',
    'O relatório inicial está no PDF anexo. O documento é confidencial e contém dados pessoais e de saúde.',
    'Caso precise de mais informações, entre em contato com o SSMA.'
  ].join('\n');
  let detalhe;
  if(!destino||coletivo&&(!config.avisarGrupo||config.grupo!==destino||grupoAviso!==destino||!/^\d+(?:-\d+)?@g\.us$/.test(destino))){
    detalhe='Aviso suspenso. O grupo original mudou ou os avisos foram desativados.';
  }else if(coletivo){
    try{detalhe=await enviar(destino,'',texto);}catch{detalhe='Falha de comunicação com o WhatsApp.';}
  }else{
    let pdf;
    try{
      const arquivo=await render(caso,false);
      if(arquivo.subarray(0,5).toString()!=='%PDF-'||arquivo.length>2600000)throw Error();
      pdf={nome:'SSMA-'+caso.protocolo+'-'+randomBytes(6).toString('hex')+'.pdf',base64:arquivo.toString('base64')};
    }catch{detalhe='Falha ao gerar o PDF. E-mail não enviado.';}
    if(pdf){
      try{detalhe=await enviar(destino,assunto,texto,{pdf});}
      catch{detalhe='Falha de comunicação com o Outlook.';}
    }
  }
  const ok=detalhe===(canal==='email'?'Outlook confirmou o envio.':'Enviado pelo WhatsApp Web');
  await db.query('UPDATE ssma_alertas SET estado=$3,detalhe=$4,atualizado=now() WHERE acidente=$1 AND canal=$2',
    [job.acidente,canal,ok?'Confirmado':'Revisar',String(detalhe||'Sem confirmação').slice(0,250)]);
  return true;
}

const emCurso=new Set();
async function canalLivre(nome,c,fn){
  if(emCurso.has(nome))return;
  emCurso.add(nome);
  try{await entregar(nome,c,fn);}finally{emCurso.delete(nome);}
}
export async function processar(){
  if(!compartilhada()||process.env.NODE_ENV==='test')return;
  try{
    const {rows:[{dados:c}]}=await pool.query('SELECT dados FROM ssma_config WHERE id=1');
    if(!c.ativo)return;
    await pool.query("UPDATE ssma_alertas SET estado='Revisar',detalhe='Confira o canal antes de repetir.' WHERE estado='Em envio' AND atualizado<now()-interval '10 minutes'");
    // Cada canal consulta a própria sala sem bloquear o outro.
    await Promise.allSettled([
      outlookAtivo()&&emPareamento().then(aberta=>!aberta&&canalLivre('email',c,enviarEmailOutlook)),
      c.avisarGrupo&&webPronto()&&salaWhatsApp.emPareamento().then(aberta=>!aberta&&canalLivre('grupo',c,async(d,a,t)=>(await enviarWhatsAppWeb(d,t)).estado))
    ]).then(rs=>{if(rs.some(r=>r.status==='rejected'))console.error('[SSMA] Falha na fila de alertas');});
  }catch(e){if(e.code!=='42P01')console.error('[SSMA]',e.code||e.name);}

}

export function iniciarSSMA(){
  const fila=setInterval(processar,10000);
  fila.unref();
  return ()=>clearInterval(fila);
}
