import {identificarBaixas,aplicarBaixas,tarefaRealizada} from './baixas.js';
import {Router} from 'express';
import {carteiras} from './carteiras.js';
import {enviarWhatsAppWeb,webAtivo,webPronto} from './whatsapp-web.js';
import {anexos} from './anexos.js';
import nodemailer from 'nodemailer';
import pool from '../../config/db.js';
import {permit} from '../../platform/auth.js';
import {buscarAuditorias,buscarLegado,buscarChecklist} from './gps.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const manage=permit('regulatorio','tratar');
export const regulatorios=Router();
regulatorios.use(permit('regulatorio'));
carteiras(regulatorios);
regulatorios.param('id',(req,res,next,id)=>uuid.test(id)?next():res.sendStatus(400));
anexos(regulatorios);

regulatorios.get('/auditorias/:id/checklist',async(req,res)=>{
 const vinculada=await pool.query('SELECT 1 FROM reg_auditoria WHERE auditoria=$1 UNION ALL SELECT 1 FROM reg_nc WHERE auditoria=$1 LIMIT 1',[req.params.id]);
 if(!vinculada.rowCount)return res.status(404).json({mensagem:'Auditoria não encontrada neste painel.'});
 try{res.json(await buscarChecklist(req.params.id));}
 catch{res.status(503).json({mensagem:'Não foi possível consultar o checklist no GPSVISTA. Confira a VPN e tente novamente.'});}
});

regulatorios.get('/',async(req,res)=>{
  const {rows}=await pool.query(`SELECT n.*,n.prazo::text AS prazo,u.nome AS responsavel_nome,
    coalesce((n.conclusao AT TIME ZONE 'America/Sao_Paulo')::date,(now() AT TIME ZONE 'America/Sao_Paulo')::date)-n.prazo AS dias
    FROM reg_nc n LEFT JOIN platform_users u ON u.id=n.responsavel
    ORDER BY n.presente DESC,(n.estado='Tratada'),n.prazo NULLS LAST,n.numero DESC,n.pergunta`);
  const sync=await pool.query('SELECT ultima FROM reg_nc_sync WHERE id=1');
  const auditorias=await pool.query('SELECT auditoria,numero,contrato,origem FROM reg_auditoria');
  res.json({itens:rows,auditorias:auditorias.rows,ultima:sync.rows[0]?.ultima??null});
});

regulatorios.post('/sincronizar',manage,async(req,res)=>{
 const db=await pool.connect();
 try{
  await db.query('BEGIN');
  const lock=await db.query('SELECT pg_try_advisory_xact_lock(701907) AS ok');
  if(!lock.rows[0].ok){await db.query('ROLLBACK');return res.status(409).json({mensagem:'Já existe uma sincronização em andamento.'});}
  let rows;
  try{rows=await buscarAuditorias();}catch{
    await db.query('ROLLBACK');return res.status(503).json({mensagem:'Falha na consulta ao GPSVISTA. Confira a VPN, as variáveis CORP_DB_* e a permissão de leitura em dw_vista. As tratativas existentes estão disponíveis.'});
  }
  const {baixas,semVinculo}=identificarBaixas(rows);
  const realizadas=new Map(baixas.map(item=>[`${item.auditoria}/${item.pergunta_id}`,{
    termino:item.termino,tarefas:item.tarefas
  }]));
  const auditorias=new Map();
  for(const {auditoria,numero,contrato,origem,filhas} of rows){
    if(auditorias.has(auditoria))continue;
    auditorias.set(auditoria,{auditoria,numero,contrato,origem:{
      ...origem,fora_origem:false,tarefas_nc:(filhas??[]).map(filha=>({...filha,realizada:tarefaRealizada(filha)}))
    }});
  }
  await db.query(`INSERT INTO reg_auditoria SELECT * FROM jsonb_to_recordset($1::jsonb)
    AS a(auditoria uuid,numero integer,contrato text,origem jsonb)
    ON CONFLICT(auditoria) DO UPDATE SET numero=excluded.numero,contrato=excluded.contrato,origem=excluded.origem`,
    [JSON.stringify([...auditorias.values()])]);
  await db.query(`UPDATE reg_auditoria
    SET origem=origem||'{"fora_origem":true,"mais_recente":false}'::jsonb
    WHERE NOT (auditoria=ANY($1::uuid[])) AND origem->>'fora_origem' IS DISTINCT FROM 'true'`,[[...auditorias.keys()]]);
  rows=rows.filter(r=>r.pergunta_id);
  await db.query('UPDATE reg_nc SET presente=false WHERE presente');
  await db.query(`INSERT INTO reg_nc(auditoria,pergunta_id,numero,pergunta,contrato,origem)
    SELECT auditoria,pergunta_id,numero,pergunta,contrato,origem FROM jsonb_to_recordset($1::jsonb)
    AS x(auditoria uuid,pergunta_id uuid,numero integer,pergunta text,contrato text,origem jsonb)
    ON CONFLICT(auditoria,pergunta_id) DO UPDATE SET pergunta=excluded.pergunta,contrato=excluded.contrato,
    numero=excluded.numero,origem=excluded.origem,presente=true`,[JSON.stringify(rows.map(({filhas,...nc})=>({
      ...nc,origem:{...nc.origem,realizada_gps:realizadas.get(`${nc.auditoria}/${nc.pergunta_id}`)??null}
    })))]);
  const tratadas=await aplicarBaixas(db,baixas,req.user.id);
  await db.query('INSERT INTO reg_nc_sync VALUES(1,now()) ON CONFLICT(id) DO UPDATE SET ultima=excluded.ultima');
  await db.query('COMMIT');res.json({total:rows.length,tratadas,semVinculo,realizadas:realizadas.size});
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
});

regulatorios.get('/responsaveis',manage,async(req,res)=>{
 const {rows}=await pool.query(`SELECT id,nome FROM platform_users WHERE ativo AND
  (role='admin' OR permissions->'regulatorio' @> '["view","tratar"]'::jsonb) ORDER BY nome`);
 res.json(rows);
});
regulatorios.get('/:id/historico',async(req,res)=>{
 const {rows}=await pool.query('SELECT e.*,u.nome FROM reg_nc_evento e JOIN platform_users u ON u.id=e.autor WHERE nc=$1 ORDER BY criado DESC',[req.params.id]);res.json(rows);
});
regulatorios.get('/:id/legado',async(req,res)=>{
 const n=await pool.query('SELECT numero FROM reg_nc WHERE id=$1',[req.params.id]);
 if(!n.rowCount)return res.sendStatus(404);
 try{res.json(await buscarLegado(n.rows[0].numero));}catch{res.status(503).json({mensagem:'Histórico GPSVISTA indisponível. Confira a conexão com a VPN.'});}
});

regulatorios.patch('/:id',manage,async(req,res)=>{
 const {responsavel,prazo,estado,nota,versao}=req.body;
 if(!['Aberta','Em tratativa','Tratada'].includes(estado)||!Number.isInteger(versao)||typeof nota!=='string'||nota.length>5000||
 (responsavel!==null&&!uuid.test(responsavel))||(prazo!==null&&(!/^\d{4}-\d\d-\d\d$/.test(prazo)||!Number.isFinite(Date.parse(prazo))||new Date(prazo).toISOString().slice(0,10)!==prazo)))
 return res.status(400).json({mensagem:'Confira o estado, o prazo, o responsável e o limite de 5.000 caracteres da tratativa.'});
 if(estado!=='Aberta'&&!responsavel||estado==='Tratada'&&!nota.trim())return res.status(400).json({mensagem:'Selecione um responsável e registre a solução antes de concluir.'});
 const db=await pool.connect();
 try{
  await db.query('BEGIN');
  if(responsavel){const u=await db.query(`SELECT id FROM platform_users WHERE id=$1 AND ativo AND
   (role='admin' OR permissions->'regulatorio' @> '["view","tratar"]'::jsonb)`,[responsavel]);
   if(!u.rowCount){await db.query('ROLLBACK');return res.status(400).json({mensagem:'Selecione um responsável ativo do Regulatório.'});}}
  const updated=await db.query(`UPDATE reg_nc SET responsavel=$1,prazo=$2,estado=$3,nota=$4,versao=versao+1,
   conclusao=CASE WHEN $3='Tratada' THEN coalesce(conclusao,now()) ELSE null END WHERE id=$5 AND versao=$6 AND presente RETURNING id`,
   [responsavel,prazo,estado,nota.trim(),req.params.id,versao]);
  if(!updated.rowCount){await db.query('ROLLBACK');return res.status(409).json({mensagem:'A NC mudou ou saiu da origem. Atualize o painel antes de editar.'});}
  await db.query("INSERT INTO reg_nc_evento(nc,autor,tipo,detalhe) VALUES($1,$2,'Tratativa',$3)",[req.params.id,req.user.id,JSON.stringify({estado,nota:nota.trim(),prazo,responsavel})]);
  await db.query('COMMIT');res.sendStatus(204);
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
});

regulatorios.post('/:id/cobrar',permit('regulatorio','cobrar'),async(req,res)=>{
 const {destino,mensagem,pedido}=req.body;
 if(!uuid.test(pedido)||typeof destino!=='string'||destino.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(destino)||/[<>,;\r\n]/.test(destino)||
 typeof mensagem!=='string'||!mensagem.trim()||mensagem.length>5000)return res.status(400).json({mensagem:'Informe um endereço de e-mail e uma mensagem de até 5.000 caracteres.'});
 const {NC_SMTP_HOST:host,NC_SMTP_FROM:from,NC_SMTP_USER:user,NC_SMTP_PASS:pass}=process.env;
 if(!host||!from)return res.status(503).json({mensagem:'O servidor de e-mail do Regulatório ainda não foi configurado. Solicite a configuração SMTP ao administrador.'});
 const n=(await pool.query("SELECT numero,contrato,pergunta FROM reg_nc WHERE id=$1 AND presente AND estado<>'Tratada'",[req.params.id])).rows[0];
 if(!n)return res.status(409).json({mensagem:'A cobrança requer uma NC aberta na origem.'});
 const evento={destino,mensagem,resultado:'Aguardando confirmação'};
 const saved=await pool.query("INSERT INTO reg_nc_evento(id,nc,autor,tipo,detalhe) VALUES($1,$2,$3,'Cobrança',$4) ON CONFLICT(id) DO NOTHING RETURNING id",[pedido,req.params.id,req.user.id,JSON.stringify(evento)]);
 if(!saved.rowCount)return res.status(409).json({mensagem:'Essa solicitação já foi registrada. Confira o histórico antes de repetir.'});
 const port=Number(process.env.NC_SMTP_PORT||587);
 const mail=nodemailer.createTransport({host,port,secure:port===465,requireTLS:port!==465,auth:user?{user,pass}:undefined,connectionTimeout:10000,socketTimeout:20000});
 try{await mail.sendMail({from,to:destino,subject:'Tratativa NC · PF - Auditoria '+n.numero,text:[n.contrato,n.pergunta,'',mensagem.trim()].join('\n')});evento.resultado='Aceita pelo servidor de e-mail';}
 catch{evento.resultado='Envio sem confirmação';}
 await pool.query('UPDATE reg_nc_evento SET detalhe=$1 WHERE id=$2',[JSON.stringify(evento),pedido]);
 res.status(evento.resultado==='Envio sem confirmação'?502:200).json({mensagem:evento.resultado});
});

regulatorios.post('/:id/cobrar-whatsapp',permit('regulatorio','cobrar'),async(req,res)=>{
  const {pedido,destino,mensagem}=req.body;
  if(!uuid.test(pedido)||typeof destino!=='string'||!/^\d{10,15}$/.test(destino)||
     typeof mensagem!=='string'||!mensagem.trim()||mensagem.length>3000){
    return res.status(400).json({mensagem:'Confira o telefone com código do país e a mensagem de até 3.000 caracteres.'});
  }
  const direto=webAtivo();
  if(direto&&!webPronto())return res.status(503).json({mensagem:'O WhatsApp da operação está desconectado.'});
  const detalhe={destino,mensagem:mensagem.trim(),resultado:direto?'Aguardando confirmação':'Mensagem preparada no painel'};
  const args=[pedido,req.params.id,req.user.id,JSON.stringify(detalhe)];
  const salvo=await pool.query(`INSERT INTO reg_nc_evento(id,nc,autor,tipo,detalhe)
    SELECT $1,id,$3,'Cobrança WhatsApp',$4 FROM reg_nc
    WHERE id=$2 AND presente AND estado<>'Tratada'
    ON CONFLICT(id) DO NOTHING RETURNING id`,args);
  if(!salvo.rowCount){
    if(direto){
      const anterior=await pool.query(`SELECT detalhe->>'resultado' AS resultado FROM reg_nc_evento
        WHERE id=$1 AND nc=$2 AND autor=$3 AND tipo='Cobrança WhatsApp'`,args.slice(0,3));
      if(!anterior.rows.length)return res.sendStatus(409);
      return res.json({resultado:anterior.rows[0].resultado});
    }
    const anterior=await pool.query(`SELECT 1 FROM reg_nc_evento e JOIN reg_nc n ON n.id=e.nc
      WHERE e.id=$1 AND e.nc=$2 AND e.autor=$3 AND e.tipo='Cobrança WhatsApp'
        AND e.detalhe=$4::jsonb AND n.presente AND n.estado<>'Tratada'`,args);
    if(!anterior.rowCount)return res.status(409).json({mensagem:'A cobrança requer uma NC aberta e um pedido válido.'});
  }
  if(direto){
    const entrega=await enviarWhatsAppWeb(destino,detalhe.mensagem);
    await pool.query('UPDATE reg_nc_evento SET detalhe=$1 WHERE id=$2',[JSON.stringify({
      ...detalhe,resultado:entrega.estado,mensagemId:entrega.mensagemId
    }),pedido]);
    return res.json({resultado:entrega.estado});
  }
  res.json({url:`https://wa.me/${destino}?text=${encodeURIComponent(detalhe.mensagem)}`});
});
