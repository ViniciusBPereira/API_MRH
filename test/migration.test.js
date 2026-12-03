import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { attachmentPath } from '../src/platform/files.js';
const sql=await readFile(new URL('../migrations/001-platform.sql',import.meta.url),'utf8');
test('legacy users merge deterministically and old accounts/domain records survive migration',async()=>{
 const db=new PGlite();try{
  await db.exec(`CREATE TABLE usuarios(id serial,nome text,email text,senha_hash text,ativo boolean,ultimo_login timestamptz);
   CREATE TABLE corp_rondas_usuarios(LIKE usuarios INCLUDING ALL,cr text);
   INSERT INTO usuarios VALUES(1,'Principal','SAME@example.test','original-hash',true,null);
   INSERT INTO corp_rondas_usuarios VALUES(10,'Rondas','same@example.test','rondas-hash',true,null,'91826'),(11,'Exclusivo Rondas','rondas@example.test','only-rondas-hash',true,null,'91962');
   CREATE TABLE mrhs(id int);INSERT INTO mrhs VALUES(100);
   CREATE TABLE contracts(id int,contract text);INSERT INTO contracts VALUES(500,'Contrato preservado');`);
  await db.exec(sql);
  const {rows}=await db.query('SELECT * FROM platform_users ORDER BY email');
  assert.equal(rows.length,2);const merged=rows.find(u=>u.email==='same@example.test');assert.equal(merged.senha_hash,'original-hash');assert.equal(merged.cr,'91826');assert.deepEqual(merged.permissions,{});
  assert.equal((await db.query('SELECT senha_hash FROM usuarios')).rows[0].senha_hash,'original-hash');
  assert.equal((await db.query('SELECT id FROM mrhs')).rows[0].id,100);assert.equal((await db.query('SELECT contract FROM contracts')).rows[0].contract,'Contrato preservado');
 }finally{await db.close();}
});
test('duplicate normalized legacy emails block migration instead of silently dropping an account',async()=>{
 const db=new PGlite();try{
 await db.exec("CREATE TABLE usuarios(id int,nome text,email text,senha_hash text,ativo boolean,ultimo_login timestamptz);INSERT INTO usuarios VALUES(1,'A','a@example.test','hash',true,null),(2,'B','A@example.test','hash2',true,null)");
 await assert.rejects(db.exec(sql),/duplicados/);
 }finally{await db.close();}
});
test('attachment resolution rejects traversal and paths outside the retained applications',()=>{
 assert.ok(attachmentPath('/uploads/action-plans/test.pdf').endsWith('test.pdf'));
 for(const name of ['/etc/passwd','/uploads/../secret','/uploads/action-plans/../../secret','/uploads/emae/a','C:/secret'])assert.throws(()=>attachmentPath(name));
});
test('legacy accounts get exclusive access by source and shared identities require review', async () => {
  const db = new PGlite();
  const permissions = await readFile(new URL('../migrations/010-acessos-legados.sql', import.meta.url), 'utf8');
  try {
    await db.exec(`
      CREATE TABLE usuarios(id int,nome text,email text,senha_hash text,ativo boolean,ultimo_login timestamptz);
      CREATE TABLE corp_rondas_usuarios(LIKE usuarios INCLUDING ALL,cr text);
      INSERT INTO usuarios VALUES(1,'BP','bp@example.test','hash-bp',true,null);
      INSERT INTO corp_rondas_usuarios VALUES(1,'Rondas','rondas@example.test','hash-rondas',false,null,'10');
    `);
    await db.exec(sql);
    await db.exec(permissions);
    const { rows } = await db.query('SELECT permissions,ativo FROM platform_users ORDER BY email');
    assert.deepEqual(rows, [
      { permissions: { radar360: ['view'] }, ativo: true },
      { permissions: { rondas: ['view'] }, ativo: false },
    ]);
    await db.exec("UPDATE corp_rondas_usuarios SET email='BP@example.test'");
    await assert.rejects(db.exec(permissions), /duas origens/);
  } finally {
    await db.close();
  }
});
