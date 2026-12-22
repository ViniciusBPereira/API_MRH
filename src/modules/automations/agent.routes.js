import {mensagemDaExecucao} from './mensagens.js';
import { openInput } from './input.js';
import { safeHealth,safeTelemetry } from './observability.js';
import { hasPermission } from '../../platform/catalog.js';
import { acceptPreview,expirePreviews } from './monitor.routes.js';
import { Router } from 'express';
import { createHash,randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import pool from '../../config/db.js';
import { packagePath } from './packages.js';
export const agentRoutes=Router();
const active="('queued','starting','running','paused')";
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
agentRoutes.use(async(req,res,next)=>{
 const token=req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];if(!token)return res.sendStatus(401);
 const agent=(await pool.query('SELECT * FROM automation_agents WHERE token_hash=$1 AND enabled=true',[createHash('sha256').update(token).digest('hex')])).rows[0];
 if(!agent)return res.sendStatus(403);req.agent=agent;next();
});
agentRoutes.post('/runs/:id/mensagens',mensagemDaExecucao);
agentRoutes.post('/runs/:id/preview',acceptPreview);
agentRoutes.post('/disconnect',async(req,res)=>{
 if(!uuid(req.body.instance_id)||req.agent.instance_id!==req.body.instance_id)return res.sendStatus(409);
 const result=await pool.query(`UPDATE automation_agents SET instance_id=null,lease_until=now(),health=$1 WHERE id=$2 AND instance_id=$3 AND NOT EXISTS(SELECT 1 FROM automation_runs r JOIN automations a ON a.id=r.automation_id WHERE a.agent_id=$2 AND r.status IN ('starting','running','paused')) RETURNING id`,[JSON.stringify({ready:false,checks:[{name:'Conexão',ok:false,required:true,message:'Executor encerrado. Inicie novamente para executar robôs.'}]}),req.agent.id,req.body.instance_id]);
 res.sendStatus(result.rowCount?204:409);
});
agentRoutes.post('/poll',async(req,res)=>{
 await expirePreviews();
 const instance=req.body.instance_id;if(!uuid(instance))return res.status(400).json({mensagem:'Instância inválida.'});
 if(req.body.platform!==req.agent.platform)return res.status(400).json({mensagem:'Plataforma do executor incompatível.'});
 const capacity=req.agent.platform==='windows'?1:(req.body.capacity??1);
 if(!Number.isInteger(capacity)||capacity<1||capacity>8)return res.status(400).json({mensagem:'Capacidade inválida.'});
 const capabilities=req.agent.platform==='linux'&&Array.isArray(req.body.capabilities)&&req.body.capabilities.includes('linux-desktop-v1')?['linux-desktop-v1']:[];
 const health=safeHealth(req.body.health);
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const g=(await client.query('SELECT * FROM automation_agents WHERE id=$1 FOR UPDATE',[req.agent.id])).rows[0];
  if(g.instance_id && g.instance_id!==instance && new Date(g.lease_until)>new Date()){await client.query('ROLLBACK');return res.status(409).json({mensagem:'Outro processo já usa este executor.'});}
  await client.query("UPDATE automation_agents SET instance_id=$1,lease_until=now()+interval '90 seconds',last_seen=now(),version=$2,capacity=$4,capabilities=$5,health=$6 WHERE id=$3",[instance,String(req.body.version||'').slice(0,40),g.id,capacity,JSON.stringify(capabilities),JSON.stringify(health)]);
  const due=await client.query(`SELECT id FROM automations WHERE agent_id=$1 AND enabled=true AND desired_state='running' AND delete_requested_at IS NULL AND next_run_at<=now() FOR UPDATE`,[g.id]);
  for(const a of due.rows){await client.query(`INSERT INTO automation_runs(id,automation_id,status) SELECT $1,$2,'queued' WHERE NOT EXISTS(SELECT 1 FROM automation_runs WHERE automation_id=$2 AND status IN ${active}) ON CONFLICT DO NOTHING`,[randomUUID(),a.id]);await client.query('UPDATE automations SET next_run_at=null WHERE id=$1',[a.id]);}
  const busy=await client.query("SELECT r.id FROM automation_runs r JOIN automations a ON a.id=r.automation_id WHERE a.agent_id=$1 AND r.status IN ('starting','running','paused')",[g.id]);
  const slots=health.ready===false?0:Math.max(0,capacity-busy.rowCount);
  if(slots){
   const queued=await client.query("SELECT r.id FROM automation_runs r JOIN automations a ON a.id=r.automation_id WHERE a.agent_id=$1 AND a.enabled=true AND a.desired_state='running' AND r.status='queued' AND a.delete_requested_at IS NULL ORDER BY r.queued_at LIMIT $2 FOR UPDATE OF r SKIP LOCKED",[g.id,slots]);
   for(const job of queued.rows)await client.query("UPDATE automation_runs SET status='starting',instance_id=$1,updated_at=now() WHERE id=$2",[instance,job.id]);
  }
  const runs=(await client.query(`SELECT r.id,r.status,r.instance_id,(r.preview_until>now()) AS preview_requested,a.id AS automation_id,a.runtime,a.entrypoint,a.arguments,a.package_root,a.package_sha256,a.package_bytes,a.timeout_seconds,a.internal_schedule,a.desired_state,a.enabled FROM automation_runs r JOIN automations a ON a.id=r.automation_id WHERE a.agent_id=$1 AND r.status IN ('starting','running','paused')`,[g.id])).rows;
  let inputBudget=10;
  for(const run of runs){
   run.inputs=[];
   if(run.status!=='running'||!run.preview_requested||run.instance_id!==instance||inputBudget===0)continue;
   const commands=await client.query('SELECT i.id,i.payload,u.role,u.permissions,u.ativo FROM automation_inputs i JOIN platform_users u ON u.id=i.actor_id WHERE i.run_id=$1 AND i.expires_at>now() ORDER BY i.created_at LIMIT $2 FOR UPDATE OF i',[run.id,inputBudget]);
   for(const command of commands.rows){
    await client.query('DELETE FROM automation_inputs WHERE id=$1',[command.id]);inputBudget--;
    if(command.ativo&&hasPermission(command,'automacoes','monitor')&&hasPermission(command,'automacoes','operate')){
     try{run.inputs.push(openInput(command.payload));}catch{/* Expired encryption key: discard rather than replay input. */}
    }
   }
  }
  const cleanup=(await client.query('SELECT id FROM automations WHERE agent_id=$1 AND delete_requested_at IS NOT NULL AND deleted_at IS NULL',[g.id])).rows.map(a=>a.id);
  await client.query('COMMIT');res.json({runs,cleanup,poll_seconds:3});
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
});
agentRoutes.get('/packages/:id',async(req,res)=>{
 if(!uuid(req.params.id))return res.sendStatus(400);
 const row=(await pool.query('SELECT id FROM automations WHERE id=$1 AND agent_id=$2 AND deleted_at IS NULL',[req.params.id,req.agent.id])).rows[0];if(!row)return res.sendStatus(404);
 const file=packagePath(row.id);
 res.download(path.basename(file),'package.zip',{root:path.dirname(file)});
});
agentRoutes.post('/runs/:id/report',async(req,res)=>{
 const {instance_id,status,exit_code,error,logs,log_truncated}=req.body;
 if(!uuid(req.params.id)||!uuid(instance_id)||!['starting','running','paused','succeeded','failed','cancelled'].includes(status)||(exit_code!==null&&exit_code!==undefined&&!Number.isInteger(exit_code)))return res.sendStatus(400);
 if(req.agent.instance_id!==instance_id)return res.status(409).json({mensagem:'Instância não possui a concessão deste executor.'});
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const run=(await client.query('SELECT r.*,a.agent_id,a.interval_seconds,a.desired_state,a.enabled FROM automation_runs r JOIN automations a ON a.id=r.automation_id WHERE r.id=$1 FOR UPDATE OF r,a',[req.params.id])).rows[0];
  if(!run||run.agent_id!==req.agent.id){await client.query('ROLLBACK');return res.sendStatus(404);}
  if(['succeeded','failed','cancelled'].includes(run.status)){await client.query('COMMIT');return res.sendStatus(204);}
  if(run.status==='queued'){await client.query('ROLLBACK');return res.sendStatus(409);}
  const terminal=['succeeded','failed','cancelled'].includes(status),message=String(error||'').slice(0,2000);
  const output=String(logs||'').replace(/\x1b\[[0-9;]*[a-zA-Z]/g,'').slice(-64000);
  const telemetry=safeTelemetry(req.body.telemetry);
  await client.query('UPDATE automation_runs SET telemetry=$1 WHERE id=$2',[JSON.stringify(telemetry),run.id]);
  await client.query(`UPDATE automation_runs SET status=$1,logs=$2,log_truncated=$3,error=$4,exit_code=$5,started_at=CASE WHEN $1 IN ('running','paused') THEN coalesce(started_at,now()) ELSE started_at END,finished_at=CASE WHEN $6 THEN now() ELSE NULL END,updated_at=now() WHERE id=$7`,[status,output,Boolean(log_truncated),message||null,exit_code??null,terminal,run.id]);
  if(terminal){
   await client.query('UPDATE automation_runs SET preview_until=null,preview_jpeg=null,preview_at=null,preview_message=null WHERE id=$1',[run.id]);
   await client.query('DELETE FROM automation_inputs WHERE run_id=$1',[run.id]);
   const failed=status==='failed';
   const updated=(await client.query(`UPDATE automations SET last_error=$1,consecutive_failures=CASE WHEN $2 THEN consecutive_failures+1 ELSE 0 END,next_run_at=CASE WHEN enabled AND desired_state='running' AND interval_seconds>0 AND $3<>'cancelled' THEN now()+interval_seconds*interval '1 second' ELSE NULL END,updated_at=now() WHERE id=$4 RETURNING consecutive_failures`,[failed?(message||'Execução terminou com erro.'):null,failed,status,run.automation_id])).rows[0];
   if(failed)await client.query('INSERT INTO automation_alerts(automation_id,run_id,message) VALUES($1,$2,$3)',[run.automation_id,run.id,message||'Execução terminou com erro.']);
   if(status==='succeeded'&&(telemetry.warning_count||telemetry.error_count))await client.query('INSERT INTO automation_alerts(automation_id,run_id,message) VALUES($1,$2,$3)',[run.automation_id,run.id,'O processo terminou com avisos ou erros nos logs. Confira as pendências antes de considerar a tarefa concluída.']);
   if(updated.consecutive_failures>=3){await client.query("UPDATE automations SET enabled=false,desired_state='stopped',next_run_at=null WHERE id=$1",[run.automation_id]);await client.query('INSERT INTO automation_alerts(automation_id,run_id,message) VALUES($1,$2,$3)',[run.automation_id,run.id,'Automação desativada após três falhas consecutivas. Revise os logs antes de ativar.']);}
  }
  await client.query('COMMIT');res.sendStatus(204);
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
});
agentRoutes.post('/cleanup/:id',async(req,res)=>{
 if(!uuid(req.params.id)||req.body.instance_id!==req.agent.instance_id)return res.sendStatus(400);
 const a=(await pool.query(`SELECT id FROM automations WHERE id=$1 AND agent_id=$2 AND delete_requested_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM automation_runs WHERE automation_id=$1 AND status IN ${active})`,[req.params.id,req.agent.id])).rows[0];
 if(!a)return res.sendStatus(409);
 await unlink(packagePath(a.id)).catch(e=>{if(e.code!=='ENOENT')throw e;});
 await pool.query('UPDATE automations SET deleted_at=now() WHERE id=$1',[a.id]);res.sendStatus(204);
});
