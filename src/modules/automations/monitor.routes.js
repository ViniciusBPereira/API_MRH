import { Router } from 'express';
import pool from '../../config/db.js';
import { permit } from '../../platform/auth.js';
import { randomUUID } from 'node:crypto';
import { validInput,sealInput } from './input.js';
export const monitorRoutes=Router();
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
monitorRoutes.post('/:id/runs/:run/monitor',permit('automacoes','monitor'),async(req,res)=>{
 if(!uuid(req.params.id)||!uuid(req.params.run))return res.sendStatus(400);
 const r=(await pool.query(`UPDATE automation_runs r SET preview_until=now()+interval '20 seconds' FROM automations a,automation_agents g WHERE r.id=$1 AND r.automation_id=$2 AND a.id=r.automation_id AND g.id=a.agent_id AND a.deleted_at IS NULL AND r.status IN ('starting','running','paused') RETURNING r.status,r.preview_jpeg,r.preview_at,r.preview_message,g.platform,g.capabilities`,[req.params.run,req.params.id])).rows[0];
 if(!r)return res.status(409).json({mensagem:'A execução não está ativa. Abra o painel de uma execução em andamento.'});
 const fresh=r.preview_at&&Date.now()-new Date(r.preview_at).getTime()<15000;
 res.json({status:r.status,platform:r.platform,interactive:r.platform==='linux'&&r.capabilities.includes('linux-desktop-v1')&&r.status==='running',image:fresh&&r.preview_jpeg?'data:image/jpeg;base64,'+Buffer.from(r.preview_jpeg).toString('base64'):null,captured_at:fresh?r.preview_at:null,message:fresh?r.preview_message:'Aguardando a tela do ambiente de execução.'});
});
monitorRoutes.post('/:id/runs/:run/input',permit('automacoes','monitor'),permit('automacoes','operate'),async(req,res,next)=>{
 if(!uuid(req.params.id)||!uuid(req.params.run)||!validInput(req.body))return res.status(400).json({mensagem:'Comando de interação inválido.'});
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const run=(await client.query(`SELECT r.id FROM automation_runs r JOIN automations a ON a.id=r.automation_id JOIN automation_agents g ON g.id=a.agent_id WHERE r.id=$1 AND a.id=$2 AND r.status='running' AND r.preview_until>now() AND a.enabled=true AND a.desired_state='running' AND g.enabled=true AND g.platform='linux' AND g.capabilities ? 'linux-desktop-v1' AND g.lease_until>now() AND r.instance_id=g.instance_id FOR UPDATE OF r`,[req.params.run,req.params.id])).rows[0];
  if(!run){await client.query('ROLLBACK');return res.status(409).json({mensagem:'Abra o painel de uma execução Linux ativa e conectada para interagir.'});}
  const count=(await client.query('SELECT count(*) AS total FROM automation_inputs WHERE run_id=$1 AND expires_at>now()',[run.id])).rows[0].total;
  if(Number(count)>=20){await client.query('ROLLBACK');return res.status(429).json({mensagem:'Aguarde os comandos anteriores.'});}
  await client.query('INSERT INTO automation_inputs(id,run_id,actor_id,payload) VALUES($1,$2,$3,$4)',[randomUUID(),run.id,req.user.id,sealInput(req.body)]);
  await client.query('COMMIT');res.status(202).json({mensagem:'Comando enviado. Aguarde a atualização da tela.'});
 }catch(e){await client.query('ROLLBACK');next(e);}finally{client.release();}
});
export async function acceptPreview(req,res){
 const {instance_id,image,message}=req.body;
 if(!uuid(req.params.id)||instance_id!==req.agent.instance_id)return res.sendStatus(409);
 let bytes=null;
 if(image!==null&&image!==undefined){
  if(typeof image!=='string'||image.length>700000||! /^[A-Za-z0-9+/]+={0,2}$/.test(image))return res.sendStatus(400);
  bytes=Buffer.from(image,'base64');if(bytes.length>512000||bytes.length<4||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)return res.sendStatus(400);
 }
 const result=await pool.query(`UPDATE automation_runs r SET preview_jpeg=$1,preview_at=now(),preview_message=$2 FROM automations a WHERE r.id=$3 AND a.id=r.automation_id AND a.agent_id=$4 AND r.instance_id=$5 AND r.preview_until>now() AND r.status IN ('starting','running','paused')`,[bytes,String(message||'').slice(0,300),req.params.id,req.agent.id,instance_id]);
 return res.sendStatus(result.rowCount?204:409);
}
export async function expirePreviews(){await pool.query("UPDATE automation_runs SET preview_jpeg=null,preview_message=null,preview_at=null,preview_until=null WHERE preview_until<now() OR (preview_until IS NOT NULL AND status IN ('succeeded','failed','cancelled'))");await pool.query("DELETE FROM automation_inputs i USING automation_runs r WHERE i.run_id=r.id AND (i.expires_at<now() OR r.status IN ('succeeded','failed','cancelled'))");}
