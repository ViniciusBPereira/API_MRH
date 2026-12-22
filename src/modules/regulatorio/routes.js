import {compartilhada} from './sessao-central.js';
import {enviarEmailOutlook} from './outlook-web.js';
import {sincronizarNC} from './sincronizacao.js';
import {Router} from 'express';
import {carteiras} from './carteiras.js';
import {enviarWhatsAppWeb,webAtivo,webPronto} from './whatsapp-web.js';
import {anexos} from './anexos.js';
import nodemailer from 'nodemailer';
import pool from '../../config/db.js';
import {permit} from '../../platform/auth.js';
import {buscarLegado,buscarChecklist,fotosDoChecklist} from './gps.js';
import {registrarLinksAuditoria} from './links.js';
import {rotasAvisos} from './avisos.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const manage=permit('regulatorio','tratar');
export const regulatorios=Router();
regulatorios.use(permit('regulatorio'));
carteiras(regulatorios);
regulatorios.param('id',(req,res,next,id)=>uuid.test(id)?next():res.sendStatus(400));
anexos(regulatorios);
registrarLinksAuditoria(regulatorios);
rotasAvisos(regulatorios);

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
  const auditorias=await pool.query(`SELECT a.auditoria,a.numero,a.contrato,jsonb_set(a.origem,'{tarefas_nc}',
    coalesce((SELECT jsonb_agg(tarefa-'checklist' ORDER BY ordem)
      FROM jsonb_array_elements(a.origem->'tarefas_nc') WITH ORDINALITY AS t(tarefa,ordem)),'[]')) AS origem
    FROM reg_auditoria a`);
  let regrasOuro=null;
  if(process.env.NC_REGRAS_OURO){
    try{
      const lista=JSON.parse(process.env.NC_REGRAS_OURO);
      if(Array.isArray(lista)&&lista.length&&lista.every(n=>typeof n==='string'&&n.trim()))regrasOuro=lista;
    }catch{ /* O indicador fica sem valor se a lista estiver indisponível. */ }
  }
  res.json({itens:rows,auditorias:auditorias.rows,ultima:sync.rows[0]?.ultima??null,regrasOuro});
});

regulatorios.post('/sincronizar',manage,async(req,res)=>{
  try{
    const resultado=await sincronizarNC({autor:req.user.id});
    if(!resultado)return res.status(409).json({mensagem:'Já existe uma sincronização em andamento.'});
    res.json(resultado);
  }catch(error){
    if(error.code==='57014')return res.status(503).json({mensagem:'A consulta ao GPSVISTA excedeu o tempo limite. O painel segue com a última sincronização concluída.'});
    res.status(503).json({mensagem:'Falha ao sincronizar o GPSVISTA. Confira a VPN e o banco da plataforma.'});
  }
});

regulatorios.get('/responsaveis',manage,async(req,res)=>{
 const {rows}=await pool.query(`SELECT id,nome FROM platform_users WHERE ativo AND
  (role='admin' OR permissions->'regulatorio' @> '["view","tratar"]'::jsonb) ORDER BY nome`);
 res.json(rows);
});
regulatorios.get('/:id/historico',async(req,res)=>{
 const {rows}=await pool.query("SELECT e.*,coalesce(e.detalhe->>'operador',u.nome) AS nome FROM reg_nc_evento e JOIN platform_users u ON u.id=e.autor WHERE nc=$1 ORDER BY criado DESC",[req.params.id]);res.json(rows);
});
regulatorios.get('/auditorias/:id/legado',async(req,res)=>{
 const {rows:[a]}=await pool.query('SELECT origem FROM reg_auditoria WHERE auditoria=$1',[req.params.id]);
 if(!a)return res.sendStatus(404);
 res.json((a.origem.tarefas_nc??[]).map(t=>({...t,checklist:fotosDoChecklist(t.checklist)})));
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
 if(!compartilhada()&&(!host||!from))return res.status(503).json({mensagem:'O servidor de e-mail do Regulatório ainda não foi configurado. Solicite a configuração SMTP ao administrador.'});
 const n=(await pool.query("SELECT numero,contrato,pergunta FROM reg_nc WHERE id=$1 AND presente AND estado<>'Tratada'",[req.params.id])).rows[0];
 if(!n)return res.status(409).json({mensagem:'A cobrança requer uma NC aberta na origem.'});
 const evento={destino,mensagem,resultado:'Aguardando confirmação'};
 const saved=await pool.query("INSERT INTO reg_nc_evento(id,nc,autor,tipo,detalhe) VALUES($1,$2,$3,'Cobrança',$4) ON CONFLICT(id) DO NOTHING RETURNING id",[pedido,req.params.id,req.user.id,JSON.stringify(evento)]);
 if(!saved.rowCount)return res.status(409).json({mensagem:'Essa solicitação já foi registrada. Confira o histórico antes de repetir.'});
 if(compartilhada()){
   evento.resultado=await enviarEmailOutlook(destino,'Tratativa NC · PF - Auditoria '+n.numero,[n.contrato,n.pergunta,'',mensagem.trim()].join('\n'));
   await pool.query('UPDATE reg_nc_evento SET detalhe=$1 WHERE id=$2',[JSON.stringify(evento),pedido]);
   return res.status(evento.resultado==='Outlook confirmou o envio.'?200:502).json({mensagem:evento.resultado});
 }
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
