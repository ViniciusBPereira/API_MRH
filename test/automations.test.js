import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile,writeFile, mkdtemp, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setupDatabase } from './database.js';
import { inspectZip,safeName,packagePath } from '../src/modules/automations/packages.js';
import { cleanupReviews } from '../src/modules/automations/review.routes.js';
process.env.JWT_SECRET='automation-test-only-12345678901234567890';
process.env.AUTOMATIONS_ROOT=await mkdtemp(path.join(tmpdir(),'projetos-automation-test-'));
const db=await setupDatabase();
const {default:app}=await import('../src/app.js');
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}/api`;
async function request(route,token,body,method=body?'POST':'GET'){
 const response=await fetch(base+route,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const raw=await response.text();let data;try{data=JSON.parse(raw);}catch{data=raw;}return {status:response.status,data};
}
let admin,reader,agentToken,agentId,automationId,runId;const instance=randomUUID();
const fixture=new URL('./fixtures/automation.zip',import.meta.url);
test.after(async()=>{await new Promise(r=>server.close(r));await db.close();await rm(process.env.AUTOMATIONS_ROOT,{recursive:true,force:true});});
test('ZIP validates paths and identifies original entrypoint without executing code',async()=>{
 for(const name of ['../main.py','C:/main.py','/main.py','a\\main.py','CON.txt','a/./b','a//b','a.'])assert.equal(safeName(name),false,name);
 const info=await inspectZip(fixture);assert.equal(info.entrypoint,'main.py');assert.equal(info.package_root,'example/');assert.equal(info.file_count,2);
 await assert.rejects(inspectZip(new URL('./fixtures/traversal.zip',import.meta.url)));
});
test('automation access follows central roles and tokens are returned only once',async()=>{
 for(const [email,role] of [['automation-admin@example.test','admin'],['automation-reader@example.test','user']]){
  const body={email,nome:'Test User',senha:'Test-password-1234'};
  assert.equal((await request('/auth/register',null,body)).status,202);
  await db.query("UPDATE platform_users SET ativo=true,role=$1,permissions=$2 WHERE email=$3",[role,JSON.stringify({automacoes:['view']}),email]);
  const login=await request('/auth/login',null,body);assert.equal(login.status,200);if(role==='admin')admin=login.data.token;else reader=login.data.token;
 }
 assert.equal((await request('/automations')).status,401);
 assert.equal((await request('/automations/agents',reader,{name:'Not allowed',platform:'windows'})).status,403);
 const registered=await request('/automations/agents',admin,{name:'Windows test',platform:'windows'});assert.equal(registered.status,201);
 agentToken=registered.data.token;agentId=registered.data.id;
 const list=await request('/automations/agents',reader);assert.equal(list.data[0].token,undefined);assert.equal(list.data[0].token_hash,undefined);
 assert.equal((await request('/automation-agent/poll',admin,{instance_id:instance,platform:'windows'})).status,401);
});
test('analysis API returns field-specific errors and preserves valid manual defaults',async()=>{
 const analyze=async(values)=>{const form=new FormData();form.append('package',new Blob([await readFile(fixture)]),'example.zip');for(const [key,value] of Object.entries({name:'Validation test',agent_id:agentId,...values}))form.append(key,value);const response=await fetch(base+'/automations/analyze',{method:'POST',headers:{Authorization:'Bearer '+admin},body:form});return {status:response.status,data:await response.json()};};
 let result=await analyze({agent_id:'not-an-id'});assert.equal(result.status,400);assert.deepEqual(Object.keys(result.data.fields),['agent_id']);assert.doesNotMatch(result.data.mensagem,/Intervalo|tempo limite/);
 result=await analyze({interval_seconds:'1'});assert.equal(result.status,400);assert.deepEqual(Object.keys(result.data.fields),['interval_seconds']);
 result=await analyze({interval_seconds:'0',timeout_seconds:'3600',arguments:' '});assert.equal(result.status,201);assert.equal(result.data.config.interval_seconds,0);assert.equal(result.data.config.timeout_seconds,3600);assert.deepEqual(result.data.config.arguments,[]);
 await request(`/automations/reviews/${result.data.id}`,admin,undefined,'DELETE');
});
test('review blocks incompatible code, enforces ownership, expires drafts and detects changed packages',async()=>{
 const linux=await request('/automations/agents',admin,{name:'Linux test',platform:'linux'});
 const analyze=async(file,agent)=>{const form=new FormData();form.append('package',new Blob([await readFile(file)]),'test.zip');form.append('name','Review test');form.append('agent_id',agent);const response=await fetch(base+'/automations/analyze',{method:'POST',headers:{Authorization:'Bearer '+admin},body:form});assert.equal(response.status,201);return response.json();};
 const blocked=await analyze(new URL('./fixtures/review-risk.zip',import.meta.url),linux.data.id);assert.equal(blocked.report.status,'blocked');
 assert.equal((await request('/automations',admin,{review_id:blocked.id,confirm_review:true})).status,409);
 await request(`/automations/reviews/${blocked.id}`,admin,undefined,'DELETE');
 const review=await analyze(fixture,agentId);
 await db.query("UPDATE platform_users SET permissions=$1 WHERE email='automation-reader@example.test'",[JSON.stringify({automacoes:['view','manage']})]);
 assert.equal((await request('/automations',reader,{review_id:review.id,confirm_review:true})).status,409);
 await db.query("UPDATE platform_users SET permissions=$1 WHERE email='automation-reader@example.test'",[JSON.stringify({automacoes:['view']})]);
 const filename=path.join(process.env.AUTOMATIONS_ROOT,'staging',review.id+'.zip');const bytes=await readFile(filename);bytes[10]^=1;await writeFile(filename,bytes);
 assert.equal((await request('/automations',admin,{review_id:review.id,confirm_review:true})).status,409);
 await db.query("UPDATE automation_uploads SET expires_at=now()-interval '1 minute' WHERE id=$1",[review.id]);
 assert.equal((await request('/automations',admin,{review_id:review.id,confirm_review:true})).status,409);
 await cleanupReviews();await assert.rejects(access(filename));assert.equal((await db.query('SELECT * FROM automation_uploads')).rows.length,0);
});
test('upload stores package without execution and reader cannot operate',async()=>{
 const form=new FormData();form.append('package',new Blob([await readFile(fixture)]),'example.zip');form.append('name','Example');form.append('agent_id',agentId);form.append('interval_seconds','60');
 assert.equal((await request('/automations',admin,{name:'Bypass'})).status,400);
 const response=await fetch(base+'/automations/analyze',{method:'POST',headers:{Authorization:'Bearer '+admin},body:form});assert.equal(response.status,201);const review=await response.json();
 assert.equal((await request('/automations',admin)).data.length,0);
 assert.equal((await request('/automations',reader,{review_id:review.id,confirm_review:true})).status,403);
 assert.equal((await request('/automations',admin,{review_id:review.id})).status,400);
 const registered=await request('/automations',admin,{review_id:review.id,confirm_review:true});assert.equal(registered.status,201);automationId=registered.data.id;
 assert.equal((await request('/automations',admin,{review_id:review.id,confirm_review:true})).status,409);
 assert.ok((await request(`/automations/${automationId}/analysis`,admin)).data.sha256);
 await access(packagePath(automationId));assert.equal((await db.query('SELECT * FROM automation_runs')).rows.length,0);
 assert.equal((await request(`/automations/${automationId}/play`,reader,{})).status,403);
 assert.equal((await request(`/automations/${automationId}/play`,admin,{})).status,202);
 assert.equal((await request(`/automations/${automationId}/play`,admin,{})).status,202);
 assert.equal((await db.query('SELECT * FROM automation_runs')).rows.length,1);
});
test('agent lease prevents duplicate agents and pause waits for executor confirmation',async()=>{
 assert.equal((await request('/automation-agent/poll',agentToken,{instance_id:instance,platform:'linux'})).status,400);
 const poll=await request('/automation-agent/poll',agentToken,{instance_id:instance,platform:'windows'});assert.equal(poll.status,200);assert.equal(poll.data.runs.length,1);runId=poll.data.runs[0].id;assert.equal(poll.data.runs[0].status,'starting');
 assert.equal((await request('/automation-agent/poll',agentToken,{instance_id:randomUUID(),platform:'windows'})).status,409);
 assert.equal((await request(`/automation-agent/runs/${runId}/report`,agentToken,{instance_id:randomUUID(),status:'running'})).status,409);
 assert.equal((await request(`/automation-agent/runs/${runId}/report`,agentToken,{instance_id:instance,status:'running'})).status,204);
 const endpoint='/automation-agent/runs/'+runId+'/mensagens';
 const body={pedido:randomUUID(),instance_id:instance,canal:'email',destino:'teste@example.test',assunto:'Teste',texto:'Teste'};
 process.env.MRH_SESSOES_COMPARTILHADAS='true';
 process.env.NC_OUTLOOK_WEB='true';
 try{
   assert.equal((await request(endpoint,null,body)).status,401);
   assert.equal((await request(endpoint,agentToken,{...body,instance_id:randomUUID()})).status,409);
   assert.equal((await request(endpoint,agentToken,{...body,destino:'a@a.co,b@b.co'})).status,400);
   assert.equal((await request(endpoint,agentToken,body)).status,502);
   assert.equal((await request(endpoint,agentToken,body)).status,409);
 }finally{delete process.env.MRH_SESSOES_COMPARTILHADAS;delete process.env.NC_OUTLOOK_WEB;}
 await request(`/automations/${automationId}/pause`,admin,{});
 const paused=await request('/automation-agent/poll',agentToken,{instance_id:instance,platform:'windows'});assert.equal(paused.data.runs[0].desired_state,'paused');assert.equal(paused.data.runs[0].status,'running');
 assert.equal((await request(`/automation-agent/runs/${runId}/report`,agentToken,{instance_id:instance,status:'paused'})).status,204);
 await request(`/automations/${automationId}/play`,admin,{});
});
test('visual monitor requires permission, current agent and fresh viewer lease',async()=>{
 const route=`/automations/${automationId}/runs/${runId}/monitor`,endpoint=`/automation-agent/runs/${runId}/preview`;
 assert.equal((await request(route,reader,{})).status,403);
 assert.equal((await request(endpoint,agentToken,{instance_id:instance,image:null})).status,409);
 assert.equal((await request(route,admin,{})).status,200);
 const poll=await request('/automation-agent/poll',agentToken,{instance_id:instance,platform:'windows'});assert.equal(poll.data.runs[0].preview_requested,true);
 assert.equal((await request(endpoint,agentToken,{instance_id:randomUUID(),image:null})).status,409);
 assert.equal((await request(endpoint,agentToken,{instance_id:instance,image:'bm90LWEtanBlZw=='})).status,400);
 const sample=(await readFile(new URL('./fixtures/preview.jpg',import.meta.url))).toString('base64');
 assert.equal((await request(endpoint,agentToken,{instance_id:instance,image:sample,message:'Synthetic preview'})).status,204);
 assert.match((await request(route,admin,{})).data.image,/^data:image\/jpeg;base64,/);
 await db.query("UPDATE automation_runs SET preview_at=now()-interval '1 minute',preview_until=now()-interval '1 second' WHERE id=$1",[runId]);
 assert.equal((await request(endpoint,agentToken,{instance_id:instance,image:sample})).status,409);
 assert.equal((await request(route,admin,{})).data.image,null);
});
test('failures persist alerts, logs permissions and subsequent interval scheduling',async()=>{
 assert.equal((await request(`/automation-agent/runs/${runId}/report`,agentToken,{instance_id:instance,status:'failed',exit_code:1,error:'Synthetic test failure',logs:'test output'})).status,204);
 const list=await request('/automations',admin);assert.equal(list.data[0].status,'failed');assert.ok(list.data[0].next_run_at);
 const alerts=await request('/automations/alerts',reader);assert.equal(alerts.data.length,1);assert.equal(alerts.data[0].message,'Synthetic test failure');
 assert.equal((await request(`/automations/${automationId}/runs/${runId}/logs`,reader)).status,403);
 assert.equal((await request(`/automations/${automationId}/runs/${runId}/logs`,admin)).data.logs,'test output');
 await request(`/automation-agent/runs/${runId}/report`,agentToken,{instance_id:instance,status:'succeeded'});
 assert.equal((await request('/automations',admin)).data[0].status,'failed');
 await db.query("UPDATE automations SET next_run_at=now()-interval '1 minute' WHERE id=$1",[automationId]);
 const next=await request('/automation-agent/poll',agentToken,{instance_id:instance,platform:'windows'});assert.equal(next.data.runs.length,1);assert.notEqual(next.data.runs[0].id,runId);runId=next.data.runs[0].id;
});
test('three scheduled failures disable automation until explicitly enabled',async()=>{
 await request(`/automation-agent/runs/${runId}/report`,agentToken,{instance_id:instance,status:'failed',error:'Second failure'});
 await db.query("UPDATE automations SET next_run_at=now()-interval '1 minute' WHERE id=$1",[automationId]);
 let poll=await request('/automation-agent/poll',agentToken,{instance_id:instance,platform:'windows'});runId=poll.data.runs[0].id;
 await request(`/automation-agent/runs/${runId}/report`,agentToken,{instance_id:instance,status:'failed',error:'Third failure'});
 const row=(await request('/automations',admin)).data[0];assert.equal(row.enabled,false);assert.equal(row.next_run_at,null);assert.equal(row.consecutive_failures,3);
 assert.equal((await request(`/automations/${automationId}/play`,admin,{})).status,409);
 await request(`/automations/${automationId}/enable`,admin,{});await request(`/automations/${automationId}/play`,admin,{});
 poll=await request('/automation-agent/poll',agentToken,{instance_id:instance,platform:'windows'});runId=poll.data.runs[0].id;
});
test('delete awaits stopped executor and removes package only after cleanup confirmation',async()=>{
 await request(`/automations/${automationId}/delete`,admin,{});
 assert.equal((await request(`/automation-agent/cleanup/${automationId}`,agentToken,{instance_id:instance})).status,409);await access(packagePath(automationId));
 const poll=await request('/automation-agent/poll',agentToken,{instance_id:instance,platform:'windows'});assert.equal(poll.data.runs[0].desired_state,'deleted');assert.deepEqual(poll.data.cleanup,[automationId]);
 await request(`/automation-agent/runs/${runId}/report`,agentToken,{instance_id:instance,status:'cancelled'});
 assert.equal((await request(`/automation-agent/cleanup/${automationId}`,agentToken,{instance_id:instance})).status,204);
 await assert.rejects(access(packagePath(automationId)));assert.equal((await request('/automations',admin)).data.length,0);
 assert.equal((await db.query('SELECT * FROM automation_runs')).rows.length,4);
 await request(`/automations/agents/${agentId}/revoke`,admin,{});
 assert.equal((await request('/automation-agent/poll',agentToken,{instance_id:instance,platform:'windows'})).status,403);
});

test('multi-entry review, health gating, warning outcomes and graceful disconnect work through the API',async()=>{
 const fresh=await request('/automations/agents',admin,{name:'Observability test',platform:'windows'});
 const token=fresh.data.token,instanceId=randomUUID();
 const form=new FormData();form.append('package',new Blob([await readFile(new URL('./fixtures/multi-entry.zip',import.meta.url))]),'multi.zip');form.append('name','Multi flow');form.append('agent_id',fresh.data.id);
 const analyzed=await fetch(base+'/automations/analyze',{method:'POST',headers:{Authorization:'Bearer '+admin},body:form});assert.equal(analyzed.status,201);
 const review=await analyzed.json();assert.equal(review.selection_required,true);assert.equal(review.candidates.length,2);
 assert.equal((await request('/automations',admin,{review_id:review.id,confirm_review:true})).status,409);
 assert.equal((await request(`/automations/reviews/${review.id}`,reader,{entrypoint:'email_flow.py'},'PATCH')).status,403);
 assert.equal((await request(`/automations/reviews/${review.id}`,admin,{entrypoint:'../outside.py'},'PATCH')).status,400);
 const selected=await request(`/automations/reviews/${review.id}`,admin,{entrypoint:'email_flow.py'},'PATCH');assert.equal(selected.status,200);assert.equal(selected.data.selection_required,false);
 const saved=await request('/automations',admin,{review_id:review.id,confirm_review:true});assert.equal(saved.status,201);const id=saved.data.id;
 await request(`/automations/${id}/play`,admin,{});
 const unavailable=await request('/automation-agent/poll',token,{instance_id:instanceId,platform:'windows',health:{ready:false,checks:[{name:'Python',ok:false,required:true,message:'Missing runtime'}]}});
 assert.equal(unavailable.data.runs.length,0);assert.equal((await request('/automations',admin)).data[0].execution.code,'blocked');
 const ready=await request('/automation-agent/poll',token,{instance_id:instanceId,platform:'windows',health:{ready:true,checks:[]}});assert.equal(ready.data.runs.length,1);const run=ready.data.runs[0].id;
 assert.equal((await request('/automation-agent/disconnect',token,{instance_id:instanceId})).status,409);
 await request(`/automation-agent/runs/${run}/report`,token,{instance_id:instanceId,status:'running',telemetry:{phase:'dependencies',message:'Installing'}});
 assert.equal((await request('/automations',admin)).data[0].execution.code,'starting');
 const outcome={instance_id:instanceId,status:'succeeded',exit_code:0,logs:'AVISO: item pendente',telemetry:{phase:'finished',warning_count:1}};
 await request(`/automation-agent/runs/${run}/report`,token,outcome);await request(`/automation-agent/runs/${run}/report`,token,outcome);
 assert.equal((await request('/automations',admin)).data[0].execution.code,'attention');
 assert.equal((await db.query('SELECT * FROM automation_alerts WHERE run_id=$1',[run])).rows.length,1);
 assert.equal((await request('/automation-agent/disconnect',token,{instance_id:instanceId})).status,204);
 assert.equal((await request('/automations/agents',admin)).data.find(a=>a.id===fresh.data.id).connected,false);
 const reconnected=await request('/automation-agent/poll',token,{instance_id:randomUUID(),platform:'windows',health:{ready:true,checks:[]}});assert.equal(reconnected.status,200);
});
