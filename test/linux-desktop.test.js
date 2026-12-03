import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setupDatabase } from './database.js';
import { validInput,sealInput,openInput } from '../src/modules/automations/input.js';
process.env.JWT_SECRET='linux-desktop-test-only-12345678901234567890';
process.env.AUTOMATIONS_ROOT=await mkdtemp(path.join(tmpdir(),'projetos-linux-test-'));
const db=await setupDatabase();const {default:app}=await import('../src/app.js');
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}/api`;
async function req(route,token,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});const raw=await r.text();let data;try{data=JSON.parse(raw);}catch{data=raw;}return {status:r.status,data};}
let admin,reader,agent,agentId;const instance=randomUUID(),automationIds=[];let runs=[];
const poll=()=>req('/automation-agent/poll',agent,{instance_id:instance,platform:'linux',capacity:2,capabilities:['linux-desktop-v1'],version:'2.0.0'});
test.after(async()=>{await new Promise(r=>server.close(r));await db.close();await rm(process.env.AUTOMATIONS_ROOT,{recursive:true,force:true});});
test('input validation and authenticated encryption reject unsupported or tampered events',()=>{
 assert.equal(validInput({type:'click',x:0.5,y:1}),true);assert.equal(validInput({type:'click',x:-1,y:0}),false);assert.equal(validInput({type:'key',key:'shell'}),false);
 const value={type:'text',text:'SYNTHETIC_PASSWORD'};const encrypted=sealInput(value);assert.ok(!encrypted.includes(value.text));assert.deepEqual(openInput(encrypted),value);
 const tampered=Buffer.from(encrypted,'base64');tampered[30]^=1;assert.throws(()=>openInput(tampered.toString('base64')));
});
test('Linux capacity claims independent jobs without exceeding configured concurrency',async()=>{
 for(const [email,role] of [['linux-admin@example.test','admin'],['linux-reader@example.test','user']]){
  const body={email,nome:'Linux Test',senha:'Linux-test-password-123'};await req('/auth/register','',body);
  await db.query('UPDATE platform_users SET ativo=true,role=$1,permissions=$2 WHERE email=$3',[role,JSON.stringify({automacoes:['view','monitor']}),email]);
  const login=await req('/auth/login','',body);if(role==='admin')admin=login.data.token;else reader=login.data.token;
 }
 const machine=await req('/automations/agents',admin,{name:'Linux test machine',platform:'linux'});agent=machine.data.token;agentId=machine.data.id;
 for(let n=0;n<3;n++){
  const form=new FormData();form.append('name','Linux job '+n);form.append('agent_id',agentId);form.append('package',new Blob([await readFile(new URL('./fixtures/automation.zip',import.meta.url))]),'fixture.zip');
  const r=await fetch(base+'/automations/analyze',{method:'POST',headers:{Authorization:'Bearer '+admin},body:form});assert.equal(r.status,201);const review=await r.json();
  const saved=await req('/automations',admin,{review_id:review.id,confirm_review:true});assert.equal(saved.status,201);automationIds.push(saved.data.id);await req(`/automations/${saved.data.id}/play`,admin,{});
 }
 const first=await poll();assert.equal(first.status,200);runs=first.data.runs;assert.equal(runs.length,2);assert.notEqual(runs[0].automation_id,runs[1].automation_id);
 assert.equal((await poll()).data.runs.length,2);assert.equal((await db.query("SELECT count(*) AS n FROM automation_runs WHERE status='queued'")).rows[0].n,1);
 assert.equal((await req('/automation-agent/poll',agent,{instance_id:instance,platform:'linux',capacity:99})).status,400);
 for(const r of runs)assert.equal((await req(`/automation-agent/runs/${r.id}/report`,agent,{instance_id:instance,status:'running'})).status,204);
});
test('desktop controls require both permissions and an active viewer; input is delivered once to its job',async()=>{
 const r=runs[0],endpoint=`/automations/${r.automation_id}/runs/${r.id}`;
 assert.equal((await req(endpoint+'/input',admin,{type:'key',key:'Enter'})).status,409);
 const monitor=await req(endpoint+'/monitor',reader,{});assert.equal(monitor.status,200);assert.equal(monitor.data.interactive,true);
 assert.equal((await req(endpoint+'/input',reader,{type:'key',key:'Enter'})).status,403);
 assert.equal((await req(endpoint+'/input',admin,{type:'key',key:'rm -rf'})).status,400);
 const command={type:'text',text:'SYNTHETIC_PASSWORD'};assert.equal((await req(endpoint+'/input',admin,command)).status,202);
 assert.doesNotMatch((await db.query('SELECT payload FROM automation_inputs')).rows[0].payload,/SYNTHETIC_PASSWORD/);
 const result=await poll();assert.deepEqual(result.data.runs.find(v=>v.id===r.id).inputs,[command]);assert.deepEqual(result.data.runs.find(v=>v.id!==r.id).inputs,[]);
 assert.deepEqual((await poll()).data.runs.find(v=>v.id===r.id).inputs,[]);assert.equal((await db.query('SELECT * FROM automation_inputs')).rows.length,0);
});
test('expired inputs are discarded and completion frees a slot for the next Linux job',async()=>{
 const r=runs[0],endpoint=`/automations/${r.automation_id}/runs/${r.id}`;
 await req(endpoint+'/monitor',admin,{});await req(endpoint+'/input',admin,{type:'key',key:'Enter'});
 await db.query("UPDATE automation_inputs SET expires_at=now()-interval '1 second'");assert.deepEqual((await poll()).data.runs.find(v=>v.id===r.id).inputs,[]);
 await req(`/automation-agent/runs/${r.id}/report`,agent,{instance_id:instance,status:'succeeded',exit_code:0});
 const next=await poll();assert.equal(next.data.runs.length,2);assert.ok(next.data.runs.some(v=>v.automation_id===automationIds[2]));assert.ok(!next.data.runs.some(v=>v.id===r.id));
});
