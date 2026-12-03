import test from 'node:test';
import assert from 'node:assert/strict';
import {safeTelemetry,safeHealth,executionState} from '../src/modules/automations/observability.js';
test('offline executors cannot present stale running jobs as confirmed execution',()=>{
 assert.equal(executionState({run_id:'r',status:'queued'}).code,'offline');
 assert.equal(executionState({run_id:'r',status:'running',last_seen:'2000-01-01'}).label,'Sem confirmação recente');
 assert.equal(executionState({run_id:'r',status:'running',last_seen:new Date(),telemetry:{phase:'dependencies'}}).code,'starting');
 assert.equal(executionState({run_id:'r',status:'running',last_seen:new Date(),telemetry:{phase:'waiting_input'}}).code,'waiting_input');
 assert.equal(executionState({run_id:'r',status:'queued',last_seen:new Date(),health:{ready:false,checks:[{required:true,ok:false,message:'Docker indisponível'}]}}).message,'Docker indisponível');
});
test('successful process exit with warnings remains an attention outcome',()=>{
 assert.equal(executionState({status:'succeeded',telemetry:{warning_count:1}}).code,'attention');
 assert.equal(executionState({status:'succeeded',telemetry:{error_count:1}}).code,'attention');
 assert.equal(executionState({status:'succeeded',telemetry:{}}).code,'succeeded');
 assert.equal(executionState({status:'failed',error:'Failed'}).message,'Failed');
});
test('telemetry and health reject arbitrary unbounded payloads and tolerate old executors',()=>{
 assert.deepEqual(safeTelemetry(undefined),{});
 const value=safeTelemetry({phase:'invalid',memory_mb:-1,elapsed_seconds:Infinity,message:'a'.repeat(900),counters:{messages:2,credentials:'secret'},progress:{current:1,total:2}});
 assert.equal(value.message.length,300);assert.equal(value.memory_mb,null);assert.equal(value.elapsed_seconds,null);assert.deepEqual(value.counters,{messages:2});
 assert.deepEqual(safeHealth({ready:'yes'}),{});assert.deepEqual(safeHealth({ready:true,checks:[null]}).checks,[]);
});
