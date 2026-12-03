import test from 'node:test';
import assert from 'node:assert/strict';
import { validateUploadConfig } from '../src/modules/automations/config.js';
import { prepareAnalysisForm } from '../../frontend/src/platform/automationForm.js';
const valid={name:'Automation',agent_id:'12345678-1234-1234-1234-123456789abc',runtime:'python'};

test('manual schedule and omitted optional values have valid defaults',()=>{
 const {config,errors}=validateUploadConfig({...valid,interval_seconds:'0',arguments:'   '});
 assert.deepEqual(errors,{});assert.equal(config.interval_seconds,0);assert.equal(config.timeout_seconds,3600);assert.deepEqual(config.arguments,[]);
 assert.deepEqual(validateUploadConfig({...valid,interval_seconds:' ',timeout_seconds:' ',entrypoint:' main.py '}).errors,{});
});
test('validation names the failing field instead of incorrectly blaming duration',()=>{
 let result=validateUploadConfig({...valid,name:' ',agent_id:'invalid',arguments:'{}'});
 assert.deepEqual(Object.keys(result.errors),['name','agent_id','arguments']);
 result=validateUploadConfig({...valid,arguments:'not-json'});assert.deepEqual(Object.keys(result.errors),['arguments']);
 result=validateUploadConfig({...valid,runtime:'ruby'});assert.deepEqual(Object.keys(result.errors),['runtime']);
 result=validateUploadConfig({...valid,interval_seconds:['60','120']});assert.deepEqual(Object.keys(result.errors),['interval_seconds']);
});
test('seconds validation accepts manual and boundary values and rejects invalid intervals',()=>{
 for(const value of [0,60,604800])assert.equal(validateUploadConfig({...valid,interval_seconds:String(value)}).errors.interval_seconds,undefined);
 for(const value of [-1,1,59,60.5,604801,'invalid'])assert.ok(validateUploadConfig({...valid,interval_seconds:String(value)}).errors.interval_seconds);
 for(const value of [30,3600,86400])assert.equal(validateUploadConfig({...valid,timeout_seconds:String(value)}).errors.timeout_seconds,undefined);
 for(const value of [0,29,86401,'invalid'])assert.ok(validateUploadConfig({...valid,timeout_seconds:String(value)}).errors.timeout_seconds);
});
function form(values){const result=new FormData();for(const [key,value] of Object.entries({...valid,timeout_minutes:'60',...values}))result.set(key,value);return result;}

test('the internal schedule passes through upload without a second timer',()=>{
 const {payload,errors}=prepareAnalysisForm(form({schedule_mode:'internal',timeout_minutes:''}));
 assert.deepEqual(errors,{});
 const values=Object.fromEntries(payload);
 assert.equal(validateUploadConfig(values).config.internal_schedule,true);
 assert.equal(values.interval_seconds,'0');
 assert.ok(validateUploadConfig({...values,interval_seconds:'60'}).errors.interval_seconds);
});
test('UI converts minutes to seconds and explicit manual mode always disables recurrence',()=>{
 let result=prepareAnalysisForm(form({schedule_mode:'repeat',interval_minutes:'1'}));
 assert.deepEqual(result.errors,{});assert.equal(result.payload.get('interval_seconds'),'60');assert.equal(result.payload.get('timeout_seconds'),'3600');
 assert.deepEqual(validateUploadConfig(Object.fromEntries(result.payload)).errors,{});
 result=prepareAnalysisForm(form({schedule_mode:'manual',interval_minutes:'invalid',timeout_minutes:'0.5',arguments:' '}));
 assert.deepEqual(result.errors,{});assert.equal(result.payload.get('interval_seconds'),'0');assert.equal(result.payload.get('timeout_seconds'),'30');assert.equal(result.payload.get('arguments'),'[]');
 result=prepareAnalysisForm(form({schedule_mode:'repeat',interval_minutes:'10080',timeout_minutes:'1440'}));assert.equal(result.payload.get('interval_seconds'),'604800');assert.equal(result.payload.get('timeout_seconds'),'86400');
});
test('UI rejects invalid duration or JSON before uploading the ZIP',()=>{
 const result=prepareAnalysisForm(form({schedule_mode:'repeat',interval_minutes:'0',timeout_minutes:'0',arguments:'oops'}));
 assert.deepEqual(Object.keys(result.errors),['interval_minutes','timeout_minutes','arguments']);assert.equal(result.payload,undefined);
});
