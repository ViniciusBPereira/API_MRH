import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import pool from '../src/config/db.js';
// Actual PostgreSQL engine in WASM; it does not exercise pg TCP pooling or the corporate VPN.
export async function setupDatabase(){
  const db=new PGlite();
  await db.exec(await readFile(new URL('../migrations/001-platform.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/002-automations.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/003-automation-review.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/004-linux-desktop.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/005-automation-observability.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/006-automation-internal-schedule.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/007-tratativas-nc.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/008-evidencias-nc.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/009-auditorias-pf.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/011-rondas-multiplos-crs.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/012-reg-carteiras.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/013-reg-inspetores-whatsapp.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/014-reg-whatsapp-grupos.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/015-reg-links-auditoria.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/016-reg-avisos-whatsapp.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/020-seguranca.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/021-ssma-gerentes.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/022-rh.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/023-rh-diario.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/024-rh-geral.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/025-contas.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/026-rh-contato.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../migrations/027-asos.sql',import.meta.url),'utf8'));
  const query=async(sql,params)=>{const result=await db.query(sql,params);return {...result,rowCount:result.affectedRows || result.rows.length};};
  pool.query=query;
  pool.connect=async()=>({query,release(){}});
  return db;
}
