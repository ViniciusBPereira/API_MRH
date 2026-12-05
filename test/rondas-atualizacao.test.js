import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import express from 'express';
import jwt from 'jsonwebtoken';
import {PGlite} from '@electric-sql/pglite';
import pool from '../src/config/db.js';
import gps from '../src/config/corpDb.js';
import {authenticate,permit} from '../src/platform/auth.js';
import rondas from '../src/modules/rondasCorp/module/rondasCorpExport.routes.js';

test('atualização pelo painel importa apenas CRs autorizados no perfil',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for(const arquivo of ['../migrations/001-platform.sql','../migrations/011-rondas-multiplos-crs.sql','../dev/schema.sql']){
    await db.exec(await readFile(new URL(arquivo,import.meta.url),'utf8'));
  }
  await db.exec(`
    CREATE SCHEMA dbo;
    CREATE TABLE dbo.tarefa(numero bigint,estruturanivel2 text,estruturahierarquiadescricao text,nome text,
      terminoreal timestamp,finalizadoporhash text);
    CREATE TABLE dbo.recurso(codigohash text,nome text);
    INSERT INTO dbo.recurso VALUES ('abc','Guarda');
    INSERT INTO dbo.tarefa VALUES (1,'91826','/a/b/c/d/e','Ronda','2026-12-03 07:15:00','abc'),
      (2,'91962','/a/b/c/d/e','Ronda','2026-12-03 09:15:00','abc');
  `);
  const userId=randomUUID(),sessionId=randomUUID();
  await db.query(`INSERT INTO platform_users(id,nome,email,senha_hash,ativo,cr,crs,permissions)
    VALUES($1,'Colaborador','colaborador@example.test','teste',true,'91826',ARRAY['91826'],'{"rondas":["view"]}')`,[userId]);
  await db.query("INSERT INTO platform_sessions(id,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[sessionId,userId]);
  t.mock.method(pool,'query',(sql,args)=>db.query(sql,args));
  t.mock.method(pool,'connect',async()=>({query:(sql,args)=>db.query(sql,args),release(){}}));
  const consultaGps=t.mock.method(gps,'query',(sql,args)=>db.query(sql,args));

  const segredoAnterior=process.env.JWT_SECRET;
  process.env.JWT_SECRET='segredo-de-teste-rondas';
  t.after(()=>{
    if(segredoAnterior===undefined)delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET=segredoAnterior;
  });
  const token=jwt.sign({},process.env.JWT_SECRET,{
    issuer:'qualidade-platform',audience:'qualidade-web',subject:userId,jwtid:sessionId
  });
  const app=express();
  app.use(express.json());
  app.use('/rondas',authenticate,permit('rondas'),rondas);
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await new Promise(resolve=>server.once('listening',resolve));
  const url=`http://127.0.0.1:${server.address().port}/rondas/sincronizar`;
  assert.equal((await fetch(url,{method:'POST'})).status,401);
  const atualizar=()=>fetch(url,{
    method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
    body:JSON.stringify({crs:['91962']})
  });
  const resposta=await atualizar();
  assert.equal(resposta.status,200);
  assert.deepEqual(await resposta.json(),{total:1});
  assert.deepEqual(consultaGps.mock.calls[0].arguments[1][0],['91826']);
  assert.deepEqual((await db.query('SELECT cr FROM corp_rondas')).rows,[{cr:'91826'}]);

  await db.query('UPDATE platform_users SET cr=NULL,crs=ARRAY[]::text[] WHERE id=$1',[userId]);
  assert.equal((await atualizar()).status,403);
  assert.equal(consultaGps.mock.callCount(),1);
});
