import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { mkdir,rename,unlink,copyFile } from 'node:fs/promises';
import path from 'node:path';
import pool from '../../config/db.js';
import { permit } from '../../platform/auth.js';
import { inspectZip,root,packagePath } from './packages.js';
import { analyzeZip } from './analysis.js';
import { validateUploadConfig } from './config.js';
const validId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const staged=id=>{if(!validId(id))throw new Error('Identificador inválido.');return path.join(root(),'staging',id+'.zip');};
const discard=filename=>unlink(filename).catch(e=>{if(e.code!=='ENOENT')console.error('Limpeza de pacote pendente:',e.code);});
export async function cleanupReviews(){const expired=await pool.query('DELETE FROM automation_uploads WHERE expires_at<now() RETURNING id');await Promise.all(expired.rows.map(row=>discard(staged(row.id))));}
export function reviewRoutes(uploader){
 const router=Router();
 router.post('/analyze',permit('automacoes','manage'),uploader.single('package'),async(req,res)=>{
  let pendingPath=req.file?.path;
  try{
   if(!req.file)throw new Error('Selecione um ZIP.');await cleanupReviews();
   const {config,errors}=validateUploadConfig(req.body);
   if(Object.keys(errors).length){await discard(pendingPath);pendingPath=null;return res.status(400).json({mensagem:Object.values(errors)[0],fields:errors});}
   const agent=(await pool.query('SELECT * FROM automation_agents WHERE id=$1 AND enabled=true',[config.agent_id])).rows[0];
   if(!agent){await discard(pendingPath);pendingPath=null;return res.status(400).json({mensagem:'Selecione um executor ativo.',fields:{agent_id:'Este executor não está disponível. Selecione outro executor ativo.'}});}
   const info=await inspectZip(req.file.path,config.entrypoint,{allowAmbiguous:true,runtime:config.runtime});
   if(config.runtime==='python'&&!info.entrypoint.endsWith('.py')||config.runtime==='node'&&!/\.[cm]?js$/.test(info.entrypoint))throw new Error('O arquivo inicial não corresponde ao runtime.');
   const report=await analyzeZip(req.file.path,info,{runtime:config.runtime,platform:agent.platform});
   const id=randomUUID();await mkdir(path.join(root(),'staging'),{recursive:true});await rename(pendingPath,staged(id));pendingPath=staged(id);
   const row=(await pool.query('INSERT INTO automation_uploads(id,user_id,config,report,package_info) VALUES($1,$2,$3,$4,$5) RETURNING expires_at',[id,req.user.id,JSON.stringify(config),JSON.stringify(report),JSON.stringify({...info,package_bytes:req.file.size})])).rows[0];
   pendingPath=null;res.status(201).json({id,report,config,candidates:info.candidates,selection_required:info.selection_required,expires_at:row.expires_at});
  }catch(e){if(pendingPath)await discard(pendingPath);res.status(400).json({mensagem:e.code?'Falha ao analisar ou armazenar o ZIP.':e.message});}
 });
 router.patch('/reviews/:id',permit('automacoes','manage'),async(req,res,next)=>{
  if(!validId(req.params.id)||typeof req.body?.entrypoint!=='string')return res.sendStatus(400);
  const client=await pool.connect();
  try{
   await client.query('BEGIN');
   const draft=(await client.query('SELECT * FROM automation_uploads WHERE id=$1 AND user_id=$2 AND expires_at>now() FOR UPDATE',[req.params.id,req.user.id])).rows[0];
   if(!draft){await client.query('ROLLBACK');return res.status(409).json({mensagem:'Análise expirada ou já utilizada. Envie o ZIP novamente.'});}
   const info=await inspectZip(staged(draft.id),req.body.entrypoint,{runtime:draft.config.runtime});
   const runtime=draft.config.runtime;
   if(runtime==='python'&&!info.entrypoint.endsWith('.py')||runtime==='node'&&!/\.[cm]?js$/.test(info.entrypoint))throw new Error('Escolha um arquivo compatível com o runtime selecionado.');
   if(info.package_sha256!==draft.package_info.package_sha256)throw new Error('O pacote mudou após o envio. Analise novamente.');
   const report=await analyzeZip(staged(draft.id),info,{runtime,platform:draft.report.platform});
   const config={...draft.config,entrypoint:info.entrypoint};
   await client.query('UPDATE automation_uploads SET config=$1,report=$2,package_info=$3 WHERE id=$4',[JSON.stringify(config),JSON.stringify(report),JSON.stringify({...info,package_bytes:draft.package_info.package_bytes}),draft.id]);
   await client.query('COMMIT');res.json({id:draft.id,report,config,candidates:info.candidates,selection_required:false,expires_at:draft.expires_at});
  }catch(e){await client.query('ROLLBACK');if(!e.code)return res.status(400).json({mensagem:e.message});next(e);}finally{client.release();}
 });
 router.delete('/reviews/:id',permit('automacoes','manage'),async(req,res)=>{
  if(!validId(req.params.id))return res.sendStatus(400);
  const removed=await pool.query('DELETE FROM automation_uploads WHERE id=$1 AND user_id=$2 RETURNING id',[req.params.id,req.user.id]);
  if(removed.rowCount)await discard(staged(req.params.id));res.sendStatus(204);
 });
 router.post('/',permit('automacoes','manage'),async(req,res,next)=>{
  if(!validId(req.body?.review_id)||req.body.confirm_review!==true)return res.status(400).json({mensagem:'Analise o ZIP e confirme a revisão antes de cadastrar.'});
  const client=await pool.connect();let target,committed=false;
  try{
   await client.query('BEGIN');
   const draft=(await client.query('SELECT * FROM automation_uploads WHERE id=$1 AND user_id=$2 AND expires_at>now() FOR UPDATE',[req.body.review_id,req.user.id])).rows[0];
   if(!draft){await client.query('ROLLBACK');return res.status(409).json({mensagem:'Análise ausente, expirada ou já utilizada. Analise novamente.'});}
   if(draft.report.status==='blocked'){await client.query('ROLLBACK');return res.status(409).json({mensagem:'Corrija os bloqueios indicados antes de cadastrar.'});}
   if(draft.package_info.selection_required){await client.query('ROLLBACK');return res.status(409).json({mensagem:'Escolha e analise o arquivo inicial antes de confirmar.'});}
   const c=draft.config,i=draft.package_info;
   const verified=await inspectZip(staged(draft.id),i.entrypoint);
   if(verified.package_sha256!==i.package_sha256){await client.query('ROLLBACK');return res.status(409).json({mensagem:'O arquivo mudou após a análise. Envie o ZIP novamente.'});}
   const agent=(await client.query('SELECT platform FROM automation_agents WHERE id=$1 AND enabled=true',[c.agent_id])).rows[0];
   if(!agent||agent.platform!==draft.report.platform){await client.query('ROLLBACK');return res.status(409).json({mensagem:'O executor foi alterado ou desativado. Analise novamente.'});}
   const id=randomUUID();await mkdir(path.join(root(),'packages'),{recursive:true});target=packagePath(id);await copyFile(staged(draft.id),target);
   await client.query(`INSERT INTO automations(id,name,description,agent_id,runtime,entrypoint,arguments,package_sha256,package_bytes,package_root,file_count,interval_seconds,timeout_seconds,created_by,analysis,internal_schedule) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,[id,c.name,c.description,c.agent_id,c.runtime,i.entrypoint,JSON.stringify(c.arguments),i.package_sha256,i.package_bytes,i.package_root,i.file_count,c.interval_seconds,c.timeout_seconds,req.user.id,JSON.stringify(draft.report),c.internal_schedule===true]);
   await client.query('DELETE FROM automation_uploads WHERE id=$1',[draft.id]);await client.query('INSERT INTO platform_audit(actor_id,action,target_id) VALUES($1,$2,$3)',[req.user.id,'automation.review.approved',id]);
   await client.query('COMMIT');committed=true;await discard(staged(draft.id));res.status(201).json({id,...i});
  }catch(e){if(!committed){await client.query('ROLLBACK');if(target)await discard(target);}next(e);}finally{client.release();}
 });
 router.get('/:id/analysis',permit('automacoes','manage'),async(req,res)=>{
  if(!validId(req.params.id))return res.sendStatus(400);const row=(await pool.query('SELECT analysis FROM automations WHERE id=$1 AND deleted_at IS NULL',[req.params.id])).rows[0];
  if(!row)return res.sendStatus(404);res.json(row.analysis||{status:'legacy',findings:[],limits:'Pacote cadastrado antes da análise prévia. Para revisar, envie uma nova versão pelo fluxo de análise.'});
 });
 return router;
}
