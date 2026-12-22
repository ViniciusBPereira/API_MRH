import pool from '../../config/db.js';
import {webPronto,enviarWhatsAppWeb,configurarGrupoSSMA,manterLinkSSMA} from '../regulatorio/whatsapp-web.js';
import {outlookAtivo,enviarEmailOutlook} from '../regulatorio/outlook-web.js';
import {compartilhada} from '../regulatorio/sessao-central.js';
import {emPareamento,salaWhatsApp} from '../regulatorio/sala-outlook.js';

export function site(){
  const url=new URL(process.env.SSMA_LINK_BASE_URL||process.env.NC_LINK_BASE_URL||'http://localhost:5173');
  if(process.env.NODE_ENV==='production'&&url.protocol!=='https:')throw Error('Configure a URL HTTPS');
  return url.origin;
}
export const link=c=>site()+'/comunicar-acidente#'+c.chave;
const chamada=c=>'Segurança do Trabalho • Comunicação de acidente\nApós o atendimento, registre a ocorrência pelo formulário. Não publique nomes, fotos ou dados de saúde neste grupo.\n'+link(c);
export async function grupo(c,manual=false){
  if(!compartilhada()||!webPronto())return {estado:'Conecte o WhatsApp e feche a sala.'};
  const ativo=c.ativo&&c.grupo&&c.robo;
  const texto=c.ativo?chamada(c):'';
  await configurarGrupoSSMA(ativo?c.grupo:'',texto);
  if(!c.ativo||!c.grupo||(!manual&&!ativo))return {estado:'Pausado'};
  return manterLinkSSMA(c.grupo,texto,manual);
}
export async function entregar(canal,config,enviar,db=pool){
  const coletivo=canal==='grupo';
  const destino=coletivo?config.grupo:canal==='email'?config.email:config.telefone;
  if(!destino)return;
  const {rows:[job]}=await db.query(`UPDATE ssma_alertas SET estado='Em envio',tentativas=tentativas+1,atualizado=now()
    WHERE (acidente,canal)=(SELECT acidente,canal FROM ssma_alertas WHERE estado='Pendente' AND canal=$1
    ORDER BY atualizado,acidente LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING acidente`,[canal]);
  if(!job)return;
  const {rows:[caso]}=await db.query("SELECT protocolo,dados->>'grupoAviso' AS grupo,dados->>'obito' AS obito FROM ssma_acidentes WHERE id=$1",[job.acidente]);
  const assunto=(caso.obito==='Sim'?'URGENTE • ':'')+'SSMA • Comunicação #'+caso.protocolo;
  const texto=coletivo?'Uma nova ocorrência foi registrada para análise do SSMA.\n\n'+chamada(config):'Nova comunicação interna de acidente #'+caso.protocolo+'. Acesse o painel restrito para verificar o caso.\n'+site()+'/seguranca?caso='+job.acidente;
  let detalhe;
  if(coletivo&&(!config.avisarGrupo||caso.grupo!==destino||!/^\d+(?:-\d+)?@g\.us$/.test(destino))){
    detalhe='Aviso suspenso. O grupo original mudou ou os avisos foram desativados.';
  }else try{detalhe=await enviar(destino,coletivo?'':assunto,texto);}catch{detalhe='Falha de comunicação. Confira o canal antes de repetir.';}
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
let monitor=false,ultimaConsulta=0;
export async function processar(){
  if(!compartilhada()||process.env.NODE_ENV==='test')return;
  try{
    const {rows:[{dados:c}]}=await pool.query('SELECT dados FROM ssma_config WHERE id=1');
    if(!c.ativo)return;
    await pool.query("UPDATE ssma_alertas SET estado='Revisar',detalhe='Confira o canal antes de repetir.' WHERE estado='Em envio' AND atualizado<now()-interval '10 minutes'");
    await Promise.allSettled([
      webPronto()&&!(await salaWhatsApp.emPareamento())&&canalLivre('whatsapp',c,async(d,a,t)=>(await enviarWhatsAppWeb(d,t)).estado),
      c.avisarGrupo&&webPronto()&&!(await salaWhatsApp.emPareamento())&&canalLivre('grupo',c,async(d,a,t)=>(await enviarWhatsAppWeb(d,t)).estado),
      outlookAtivo()&&!(await emPareamento())&&canalLivre('email',c,enviarEmailOutlook)
    ]).then(rs=>{if(rs.some(r=>r.status==='rejected'))console.error('[SSMA] Falha na fila de alertas');});
  }catch(e){if(e.code!=='42P01')console.error('[SSMA]',e.code||e.name);}

}

export async function monitorar(){
  if(monitor||!compartilhada()||!webPronto())return;
  monitor=true;
  try{
    const {rows:[{dados:c}]}=await pool.query('SELECT dados FROM ssma_config WHERE id=1');
    if(c.ativo&&c.grupo&&c.robo){
      if(Date.now()-ultimaConsulta>60000){ultimaConsulta=Date.now();await grupo(c);}
      else await configurarGrupoSSMA(c.grupo,chamada(c));
    }else await configurarGrupoSSMA('','');
  }catch(e){if(e.code!=='42P01')console.error('[SSMA grupo]',e.code||e.name);}
  finally{monitor=false;}
}
export function iniciarSSMA(){
  const fila=setInterval(processar,10000),bot=setInterval(monitorar,15000);
  fila.unref();bot.unref();
  return ()=>{clearInterval(fila);clearInterval(bot);};
}
