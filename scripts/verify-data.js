import '../src/config/env.js';
import pool from '../src/config/db.js';
import { createHash } from 'node:crypto';
import { readFile,writeFile,readdir } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
const tables={contracts:'id',visits:'id',tracking:'id',action_plans:'id',punctual_actions:'id',corp_rondas:'tarefa_numero'};
const [mode,file,other]=process.argv.slice(2);
try{
 if(mode==='compare'){
   const before=JSON.parse(await readFile(file,'utf8')),after=JSON.parse(await readFile(other,'utf8'));
   if(JSON.stringify(before.tables)!==JSON.stringify(after.tables)||JSON.stringify(before.uploads)!==JSON.stringify(after.uploads))throw new Error('DIVERGÊNCIA: dados ou anexos diferem. Não libere a nova versão até explicar as diferenças.');
   console.log('OK: contagens e hashes das seis tabelas e dos anexos coincidem.');
 }else if(mode==='capture'&&file){
   const client=await pool.connect();const snapshot={capturedAt:new Date().toISOString(),tables:{},uploads:{}};
   try{
     await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
     await client.query("SET LOCAL TIME ZONE 'UTC'");
     for(const [table,key] of Object.entries(tables)){
       const digest=createHash('sha256');let count=0;
       await client.query(`DECLARE rows_cursor NO SCROLL CURSOR FOR SELECT to_jsonb(t)::text AS value FROM ${table} t ORDER BY ${key}`);
       for(;;){const {rows}=await client.query('FETCH FORWARD 1000 FROM rows_cursor');if(!rows.length)break;for(const row of rows){digest.update(row.value+'\n');count++;}}
       await client.query('CLOSE rows_cursor');snapshot.tables[table]={count,sha256:digest.digest('hex')};
     }
     await client.query('COMMIT');
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
   async function scan(dir){for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const location=path.join(dir,entry.name);if(entry.isDirectory())await scan(location);else if(entry.isFile()){const hash=createHash('sha256');for await(const chunk of createReadStream(location))hash.update(chunk);snapshot.uploads[path.relative('uploads',location).replaceAll('\\','/')]=hash.digest('hex');}else throw new Error('Link simbólico em uploads. Verifique e copie o arquivo real.');}}
   for(const folder of ['action-plans','punctual-actions'])await scan(path.join('uploads',folder));
   await writeFile(file,JSON.stringify(snapshot,null,2)+'\n',{flag:'wx'});console.log('Inventário gravado. Compare antes/depois com a operação antiga parada.');
 }else throw new Error('Uso: node scripts/verify-data.js capture arquivo.json | compare antes.json depois.json');
}catch(e){console.error(e.message);process.exitCode=1;}finally{await pool.end();}
