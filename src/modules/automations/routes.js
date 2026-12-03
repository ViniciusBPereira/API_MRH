import { monitorRoutes } from './monitor.routes.js';
import { executionState } from './observability.js';
import { reviewRoutes } from './review.routes.js';
import { Router } from 'express';
import multer from 'multer';
import { randomUUID,randomBytes,createHash } from 'node:crypto';
import { mkdir,rename,unlink } from 'node:fs/promises';
import path from 'node:path';
import pool from '../../config/db.js';
import { permit,adminOnly } from '../../platform/auth.js';
import { root,MAX_PACKAGE,inspectZip,packagePath } from './packages.js';
export const automations=Router();
const active="('queued','starting','running','paused')";
const validId=id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const fail=(res,status,mensagem)=>res.status(status).json({mensagem});
const audit=(client,actor,action,target)=>client.query('INSERT INTO platform_audit(actor_id,action,target_id) VALUES($1,$2,$3)',[actor,action,target]);
const uploader=multer({storage:multer.diskStorage({destination(req,file,cb){mkdir(path.join(root(),'incoming'),{recursive:true}).then(()=>cb(null,path.join(root(),'incoming')),cb);},filename(req,file,cb){cb(null,randomUUID()+'.zip');}}),limits:{fileSize:MAX_PACKAGE,files:1,fields:20,fieldSize:32000}});
automations.use(permit('automacoes'));
automations.get('/',async(req,res)=>{
 const {rows}=await pool.query(`SELECT a.id,a.name,a.description,a.agent_id,a.runtime,a.entrypoint,a.arguments,a.enabled,a.desired_state,a.interval_seconds,a.timeout_seconds,a.internal_schedule,a.next_run_at,a.last_error,a.consecutive_failures,a.delete_requested_at,a.package_bytes,a.file_count,a.created_at,g.name AS agent_name,g.platform,g.last_seen,g.enabled AS agent_enabled,g.health,(g.lease_until>now()) AS connected,
 r.id AS run_id,r.status,r.queued_at,r.started_at,r.finished_at,r.exit_code,r.error,r.telemetry,r.updated_at AS reported_at FROM automations a JOIN automation_agents g ON g.id=a.agent_id
 LEFT JOIN LATERAL(SELECT * FROM automation_runs WHERE automation_id=a.id ORDER BY queued_at DESC LIMIT 1) r ON true WHERE a.deleted_at IS NULL ORDER BY a.created_at DESC`);
 res.json(rows.map(row=>({...row,execution:executionState(row)})));
});
automations.get('/agents',async(req,res)=>res.json((await pool.query('SELECT id,name,platform,enabled,last_seen,version,capacity,capabilities,health,(lease_until>now()) AS connected FROM automation_agents ORDER BY created_at')).rows));
automations.post('/agents',adminOnly,async(req,res)=>{
 const {name,platform}=req.body;if(typeof name!=='string'||!name.trim()||name.length>120||!['windows','linux'].includes(platform))return fail(res,400,'Nome e plataforma do executor são obrigatórios.');
 const token=randomBytes(32).toString('hex'),id=randomUUID();await pool.query('INSERT INTO automation_agents(id,name,platform,token_hash) VALUES($1,$2,$3,$4)',[id,name.trim(),platform,createHash('sha256').update(token).digest('hex')]);await audit(pool,req.user.id,'automation.agent.created',id);res.status(201).json({id,token});
});
automations.post('/agents/:id/revoke',adminOnly,async(req,res)=>{
 if(!validId(req.params.id))return fail(res,400,'Executor inválido.');
 await pool.query('UPDATE automation_agents SET enabled=false WHERE id=$1',[req.params.id]);await audit(pool,req.user.id,'automation.agent.revoked',req.params.id);res.sendStatus(204);
});
automations.get('/alerts',async(req,res)=>res.json((await pool.query(`SELECT e.*,a.name FROM automation_alerts e JOIN automations a ON a.id=e.automation_id WHERE a.deleted_at IS NULL ORDER BY (e.acknowledged_at IS NULL) DESC,e.created_at DESC LIMIT 100`)).rows));
automations.post('/alerts/:id/ack',permit('automacoes','operate'),async(req,res)=>{if(!/^\d+$/.test(req.params.id))return fail(res,400,'Alerta inválido.');await pool.query('UPDATE automation_alerts SET acknowledged_at=now(),acknowledged_by=$1 WHERE id=$2',[req.user.id,req.params.id]);res.sendStatus(204);});
automations.use(reviewRoutes(uploader));
automations.use(monitorRoutes);

automations.get('/:id/runs',async(req,res)=>{if(!validId(req.params.id))return fail(res,400,'Automação inválida.');res.json((await pool.query('SELECT id,status,queued_at,started_at,finished_at,exit_code,error,log_truncated,telemetry,updated_at FROM automation_runs WHERE automation_id=$1 ORDER BY queued_at DESC LIMIT 50',[req.params.id])).rows);});
automations.get('/:id/runs/:run/logs',permit('automacoes','logs'),async(req,res)=>{if(!validId(req.params.id)||!validId(req.params.run))return fail(res,400,'Execução inválida.');const row=(await pool.query('SELECT logs,log_truncated FROM automation_runs WHERE id=$1 AND automation_id=$2',[req.params.run,req.params.id])).rows[0];if(!row)return fail(res,404,'Execução não encontrada.');res.json(row);});
automations.post('/:id/:action',async(req,res,next)=>{
 const action=req.params.action;
 if(!['play','pause','stop','disable','enable','delete'].includes(action))return next();
 return permit('automacoes',['delete','enable','disable'].includes(action)?'manage':'operate')(req,res,async()=>{
  if(!validId(req.params.id))return fail(res,400,'Automação inválida.');
  const client=await pool.connect();
  try{
   await client.query('BEGIN');const a=(await client.query('SELECT * FROM automations WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[req.params.id])).rows[0];
   if(!a){await client.query('ROLLBACK');return fail(res,404,'Automação não encontrada.');}
   if(a.delete_requested_at){await client.query('ROLLBACK');return fail(res,409,'A exclusão já foi solicitada; aguarde o executor.');}
   const run=(await client.query(`SELECT * FROM automation_runs WHERE automation_id=$1 AND status IN ${active}`,[a.id])).rows[0];
   if(action==='play'){
    if(!a.enabled){await client.query('ROLLBACK');return fail(res,409,'Ative a automação antes de executar.');}
    if(!run)await client.query("INSERT INTO automation_runs(id,automation_id,status,requested_by) VALUES($1,$2,'queued',$3)",[randomUUID(),a.id,req.user.id]);
    await client.query("UPDATE automations SET desired_state='running',next_run_at=null,consecutive_failures=0 WHERE id=$1",[a.id]);
   }else if(action==='pause'){
    if(!run){await client.query('ROLLBACK');return fail(res,409,'Não há execução para pausar.');}
    await client.query("UPDATE automations SET desired_state='paused' WHERE id=$1",[a.id]);
   }else{
    const desired=action==='delete'?'deleted':'stopped';
    await client.query(`UPDATE automations SET desired_state=$1,enabled=CASE WHEN $2='disable' THEN false WHEN $2='enable' THEN true ELSE enabled END,next_run_at=null,delete_requested_at=CASE WHEN $2='delete' THEN now() ELSE delete_requested_at END WHERE id=$3`,[desired,action,a.id]);
    if(run?.status==='queued')await client.query("UPDATE automation_runs SET status='cancelled',finished_at=now() WHERE id=$1",[run.id]);
   }
   await client.query('UPDATE automations SET updated_at=now() WHERE id=$1',[a.id]);await audit(client,req.user.id,'automation.'+action,a.id);await client.query('COMMIT');res.status(202).json({mensagem:'Comando registrado. O executor confirmará a alteração.'});
  }catch(e){await client.query('ROLLBACK');next(e);}finally{client.release();}
 });
});
