import {compartilhada} from './sessao-central.js';
import {enviarEmailOutlook} from './outlook-web.js';
import {createHmac,randomUUID} from 'node:crypto';
import pool from '../../config/db.js';
import {adminOnly,permit} from '../../platform/auth.js';
import {baseDoLink,hash} from './links.js';
import {enviarEmail} from './smtp.js';
import {sincronizarNC} from './sincronizacao.js';
import {enviarWhatsAppWeb,webAtivo,webPronto} from './whatsapp-web.js';

const autor='cca459c9-6ee5-44c6-acbe-55e0b053dc7c';
const intervalo=5*60*1000;
const horaGps=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'medium'});
const ativo=()=>process.env.NC_WHATSAPP_AUTO==='true';
const telefone=/^[1-9]\d{9,14}$/;
const testeLocal=()=>process.env.NODE_ENV==='development'&&process.env.SERVE_FRONTEND==='true'&&
  process.env.NC_TESTE_ENVIO==='true';
function baseAutomatica(){
  const base=baseDoLink();
  if(process.env.NODE_ENV==='production'&&(!process.env.NC_LINK_BASE_URL||!base?.startsWith('https://')))return null;
  return base;
}

function inicioDosAvisos(){
  const valor=process.env.NC_WHATSAPP_AUTO_FROM||'';
  return /(?:Z|[+-]\d\d:\d\d)$/i.test(valor)&&Number.isFinite(Date.parse(valor))?new Date(valor):null;
}

export function rotasAvisos(router){
  const cobrar=permit('regulatorio','cobrar'),tratar=permit('regulatorio','tratar');
  router.get('/avisos-whatsapp',cobrar,async(_req,res)=>{
    const contatos=await pool.query('SELECT cr,gerente,supervisor FROM reg_nc_contatos_cr');
    const ultimos=await pool.query(`SELECT a.numero,a.contrato,v.telefone,v.estado,v.atualizado,v.detalhe
      FROM reg_nc_aviso_whatsapp v JOIN reg_auditoria a USING(auditoria)
      ORDER BY v.atualizado DESC LIMIT 30`);
    const sync=await pool.query('SELECT ultima_automatica FROM reg_nc_sync WHERE id=1');
    res.json({ativo:ativo(),inicio:inicioDosAvisos(),configurado:Boolean(baseAutomatica()&&webAtivo()),sessao:webPronto(),ultima:sync.rows[0]?.ultima_automatica,
      contatos:contatos.rows,ultimos:ultimos.rows,testeLocal:testeLocal()&&_req.user.role==='admin'});
  });
  router.post('/avisos-whatsapp/testar',adminOnly,async(req,res)=>{
    if(!testeLocal())return res.sendStatus(404);
    const email=process.env.NC_TESTE_EMAIL||'';
    const whatsapp=process.env.NC_TESTE_WHATSAPP||'';
    if(!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email)||!telefone.test(whatsapp)){
      return res.status(400).json({mensagem:'Confira o e-mail e o WhatsApp configurados no inicializador de teste.'});
    }
    if(!webPronto())return res.status(409).json({mensagem:'Conecte o WhatsApp de teste pelo QR Code antes de enviar.'});
    const assunto='Teste de envio · Tratativa NC';
    const texto='Mensagem de teste da plataforma local de Tratativa NC. Nenhuma auditoria foi cobrada.';
    const [porEmail,porWhatsApp]=await Promise.all([(compartilhada()?enviarEmailOutlook:enviarEmail)(email,assunto,texto),enviarWhatsAppWeb(whatsapp,texto)]);
    res.json({email:porEmail,whatsapp:porWhatsApp.estado});
  });
  router.put('/avisos-whatsapp',cobrar,tratar,async(req,res)=>{
    const {cr,gerente,supervisor}=req.body;
    if(typeof cr!=='string'||!cr||cr.length>120||![gerente,supervisor].every(numeros=>
      Array.isArray(numeros)&&numeros.length<=20&&numeros.every(n=>typeof n==='string'&&telefone.test(n)))){
      return res.status(400).json({mensagem:'Informe até 20 números completos por função, com DDI e DDD.'});
    }
    const salvo=await pool.query(`INSERT INTO reg_nc_contatos_cr(cr,gerente,supervisor)
      SELECT $1,$2,$3 WHERE EXISTS(SELECT 1 FROM reg_auditoria WHERE origem->>'cr_id'=$1)
      ON CONFLICT(cr) DO UPDATE SET gerente=excluded.gerente,supervisor=excluded.supervisor RETURNING cr`,
      [cr,[...new Set(gerente)],[...new Set(supervisor)]]);
    if(!salvo.rows.length)return res.status(404).json({mensagem:'CR não encontrado nas auditorias sincronizadas.'});
    res.sendStatus(204);
  });
}

export async function prepararAvisos(banco,inicio){
  return banco.query(`INSERT INTO reg_nc_aviso_whatsapp(auditoria,telefone)
    SELECT a.auditoria,d.telefone FROM reg_auditoria a
    JOIN reg_nc_contatos_cr c ON c.cr=a.origem->>'cr_id'
    CROSS JOIN LATERAL (SELECT DISTINCT unnest(c.gerente||c.supervisor) AS telefone) d
    WHERE a.origem->>'fora_origem' IS DISTINCT FROM 'true'
      AND (a.origem->>'execucao')::timestamp >= ($1::timestamptz AT TIME ZONE 'America/Sao_Paulo')
      AND EXISTS (SELECT 1 FROM reg_nc n WHERE n.auditoria=a.auditoria AND n.presente AND n.estado<>'Tratada')
    ON CONFLICT (auditoria,telefone) DO UPDATE SET estado='pendente',atualizado=now(),detalhe=NULL
      WHERE reg_nc_aviso_whatsapp.estado='cancelado'`,[inicio]);
}

export async function despacharAvisos(banco,base,enviar,pronto){
  // Reservar antes do envio evita duplicação quando o processo cai sem receber confirmação.
  const {rows}=await banco.query(`WITH fila AS (
    SELECT auditoria,telefone FROM reg_nc_aviso_whatsapp WHERE estado='pendente'
    ORDER BY atualizado,auditoria,telefone LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  UPDATE reg_nc_aviso_whatsapp v SET estado='incerto',atualizado=now(),detalhe='Envio ainda sem confirmação'
  FROM fila WHERE (v.auditoria,v.telefone)=(fila.auditoria,fila.telefone)
  RETURNING v.auditoria,v.telefone`);
  if(!rows.length)return false;
  const {auditoria,telefone:destino}=rows[0];
  const concluir=(estado,detalhe)=>banco.query('UPDATE reg_nc_aviso_whatsapp SET estado=$3,atualizado=now(),detalhe=$4 WHERE auditoria=$1 AND telefone=$2',
    [auditoria,destino,estado,detalhe]);
  const {rows:[a]}=await banco.query(`SELECT a.numero,a.contrato,a.origem->>'colaborador' AS vigilante,
    (SELECT array_agg(n.pergunta ORDER BY n.pergunta) FROM reg_nc n
      WHERE n.auditoria=a.auditoria AND n.presente AND n.estado<>'Tratada') AS perguntas
    FROM reg_auditoria a JOIN reg_nc_contatos_cr c ON c.cr=a.origem->>'cr_id'
    WHERE a.auditoria=$1 AND $2=ANY(c.gerente||c.supervisor)
      AND a.origem->>'fora_origem' IS DISTINCT FROM 'true'`,[auditoria,destino]);
  if(!a?.perguntas?.length){await concluir('cancelado','Sem pendências ou destinatário removido');return true;}
  if(!pronto()){await concluir('pendente','WhatsApp desconectado');return false;}
  const token=createHmac('sha256',process.env.JWT_SECRET).update('regulatorio/aviso/v1/'+auditoria).digest('base64url');
  await banco.query(`INSERT INTO reg_auditoria_link(id,auditoria,token_hash,criado_por)
    VALUES($1,$2,$3,$4) ON CONFLICT (token_hash) DO UPDATE SET expira_em=excluded.expira_em`,
    [randomUUID(),auditoria,hash(token),autor]);
  const mensagem=['Auditoria PF #'+a.numero+' · '+a.contrato,
    'Vigilante auditado: '+(a.vigilante||'não identificado'),'',a.perguntas.length+' NC(s) pendente(s)',
    ...a.perguntas.slice(0,10).map(p=>'• '+p.slice(0,180)),
    'Veja todas as NCs e registre as tratativas em:',base+'/tratativa-operacao#'+token].join('\n');
  const entrega=await enviar(destino,mensagem);
  if(entrega.mensagemId)await concluir('enviado',entrega.estado);
  else if(entrega.estado==='WhatsApp desconectado'){await concluir('pendente',entrega.estado);return false;}
  else await concluir(entrega.estado==='Número indisponível no WhatsApp'?'falhou':'incerto',entrega.estado);
  return true;
}

export function iniciarAvisos(){
  const inicio=inicioDosAvisos();
  const base=baseAutomatica();
  if(!ativo())return async()=>{};
  if(!inicio||!base||!webAtivo()){
    console.error('[Regulatório] Configure NC_WHATSAPP_AUTO_FROM, o endereço do link e NC_WHATSAPP_WEB para ativar os avisos.');
    return async()=>{};
  }
  let trabalho,ultimaTentativaCompleta=0;
  const executar=()=>{
    if(trabalho)return;
    trabalho=(async()=>{
      const {rows:[sync]}=await pool.query('SELECT ultima_automatica,ultima_completa FROM reg_nc_sync WHERE id=1');
      const marco=sync?.ultima_automatica?new Date(sync.ultima_automatica).getTime()-48*60*60*1000:inicio.getTime();
      const desde=horaGps.format(new Date(Math.max(inicio.getTime(),marco)));
      try{await sincronizarNC({autor,desde});}
      catch(e){console.error('[Regulatório] Falha ao sincronizar auditorias:',e.code||e.name);}
      await prepararAvisos(pool,inicio);
      for(let i=0;i<20&&webPronto();i++){
        if(!await despacharAvisos(pool,base,enviarWhatsAppWeb,webPronto))break;
      }
      const agora=Date.now();
      if(agora-(Date.parse(sync?.ultima_completa)||0)>=24*60*60*1000&&agora-ultimaTentativaCompleta>=60*60*1000){
        ultimaTentativaCompleta=agora;
        try{await sincronizarNC({autor});}
        catch(e){console.error('[Regulatório] Falha na atualização completa dos indicadores:',e.code||e.name);}
      }
    })().catch(e=>console.error('[Regulatório] Falha na fila do WhatsApp:',e.code||e.name)).finally(()=>{trabalho=null;});
  };
  const timer=setInterval(executar,intervalo);
  const primeiro=setTimeout(executar,15000);
  return async()=>{clearTimeout(primeiro);clearInterval(timer);await trabalho;};
}
