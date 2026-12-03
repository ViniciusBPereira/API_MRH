import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectZip } from '../src/modules/automations/packages.js';
import { analyzeZip } from '../src/modules/automations/analysis.js';
test('static review detects Windows compatibility, undeclared imports and secrets without exposing values',async()=>{
 const file=new URL('./fixtures/review-risk.zip',import.meta.url);const info=await inspectZip(file);
 const windows=await analyzeZip(file,info,{platform:'windows',runtime:'python'});
 assert.equal(windows.status,'review');assert.ok(windows.findings.some(f=>f.code==='windows'));assert.ok(windows.findings.some(f=>f.code==='dependency-openpyxl'));assert.ok(windows.findings.some(f=>f.code==='credentials'));
 assert.doesNotMatch(JSON.stringify(windows),/FIXTURE_ONLY_DO_NOT_USE|ANOTHER_FIXTURE_SECRET/);
 const linux=await analyzeZip(file,info,{platform:'linux',runtime:'python'});assert.equal(linux.status,'blocked');assert.ok(linux.findings.some(f=>f.code==='linux-clipboard-compat'&&f.severity==='blocker'));
});

test('Linux browser review allows the supported Chrome and image clipboard adapters',async()=>{
 const file=new URL('./fixtures/linux-browser.zip',import.meta.url);const info=await inspectZip(file);
 const report=await analyzeZip(file,info,{platform:'linux',runtime:'python'});
 assert.equal(report.environment,'linux-browser-v1');assert.notEqual(report.status,'blocked');
 for(const code of ['linux-browser-compat','linux-clipboard-compat'])assert.ok(report.findings.some(f=>f.code===code&&f.severity==='warning'));
});

test('Linux browser review still blocks native Windows APIs including the registry',async()=>{
 for(const name of ['windows-com.zip','windows-registry.zip','windows-dll.zip']){
  const file=new URL('./fixtures/'+name,import.meta.url);const info=await inspectZip(file);
  const report=await analyzeZip(file,info,{platform:'linux',runtime:'python'});
  assert.equal(report.status,'blocked');assert.ok(report.findings.some(f=>f.code==='windows-native'&&f.severity==='blocker'));
 }
});

test('entrypoint detection follows the selected runtime in mixed packages',async()=>{
 const file=new URL('./fixtures/mixed-runtime.zip',import.meta.url);
 assert.equal((await inspectZip(file,'',{runtime:'node',allowAmbiguous:true})).entrypoint,'index.js');
 assert.equal((await inspectZip(file,'',{runtime:'python',allowAmbiguous:true})).entrypoint,'main.py');
});
