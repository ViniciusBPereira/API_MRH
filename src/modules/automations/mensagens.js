import {compartilhada} from '../regulatorio/sessao-central.js';
import {enviarEmailOutlook,outlookAtivo} from '../regulatorio/outlook-web.js';
import {enviarWhatsAppWeb,webPronto} from '../regulatorio/whatsapp-web.js';
import pool from '../../config/db.js';

const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
export async function mensagemDaExecucao(req,res){
  if(!compartilhada())return res.sendStatus(404);
  const {instance_id,pedido,canal,destino,texto,assunto}=req.body||{};
  const email=canal==='email';
  if(!uuid(req.params.id)||!uuid(instance_id)||!uuid(pedido)||
    typeof texto!=='string'||!texto.trim()||texto.length>5000||
    typeof destino!=='string'||destino.length>254||
    (email?(!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(destino)||
      typeof assunto!=='string'||!assunto.trim()||assunto.length>180||/[\r\n]/.test(assunto)):
      (canal!=='whatsapp'||!/^[1-9]\d{9,14}$/.test(destino))))return res.sendStatus(400);
  const id=req.params.id.toLowerCase();
  const chave=id+':'+pedido.toLowerCase();
  const db=await pool.connect();
  let registro;
  try{
    await db.query('BEGIN');
    const run=await db.query(`SELECT r.id FROM automation_runs r JOIN automations a ON a.id=r.automation_id
      JOIN automation_agents g ON g.id=a.agent_id
      WHERE r.id=$1 AND g.id=$2 AND r.instance_id=$3 AND g.instance_id=$3 AND g.enabled
        AND g.lease_until>now() AND r.status='running' AND a.enabled AND a.desired_state='running'
        AND a.delete_requested_at IS NULL FOR UPDATE OF r`,[id,req.agent.id,instance_id]);
    if(!run.rowCount){await db.query('ROLLBACK');return res.sendStatus(409);}
    const anterior=await db.query("SELECT details FROM platform_audit WHERE action='automation.message' AND target_id=$1",[chave]);
    if(anterior.rowCount){await db.query('COMMIT');return res.status(409).json(anterior.rows[0].details);}
    if(email?!outlookAtivo():!webPronto()){await db.query('ROLLBACK');return res.sendStatus(503);}
    const salvo=await db.query("INSERT INTO platform_audit(action,target_id,details) VALUES('automation.message',$1,$2) RETURNING id",
      [chave,JSON.stringify({canal,estado:'Solicitado',agente:req.agent.id})]);
    registro=salvo.rows[0].id;
    await db.query('COMMIT');
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
  const estado=email?await enviarEmailOutlook(destino,assunto,texto):(await enviarWhatsAppWeb(destino,texto)).estado;
  const ok=email?estado==='Outlook confirmou o envio.':estado==='Enviado pelo WhatsApp Web';
  await pool.query('UPDATE platform_audit SET details=$2 WHERE id=$1',[registro,JSON.stringify({canal,estado,ok,agente:req.agent.id})]);
  res.status(ok?200:502).json({canal,estado,ok});
}
