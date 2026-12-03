import '../src/config/env.js';
import pool from '../src/config/db.js';
import { readFile } from 'node:fs/promises';
const client=await pool.connect();
try{
  if(!process.argv[2]) throw new Error('Informe o caminho do JSON de produção.');
  const state=JSON.parse(await readFile(process.argv[2],'utf8'));
  if(!Array.isArray(state.guests)||!Array.isArray(state.managers)) throw new Error('Formato de lista inválido.');
  if(state.history!==undefined && !Array.isArray(state.history))throw new Error('Histórico inválido. Preserve o original e verifique o arquivo antes de importar.');
  for(const list of [state.guests,state.managers]){
    if(list.some(item=>!item || typeof item.id!=='string' || !item.id || typeof item.name!=='string'))throw new Error('Registro sem id/nome válido. Importação cancelada.');
    if(new Set(list.map(item=>item.id)).size!==list.length)throw new Error('IDs duplicados na lista. Importação cancelada.');
  }
  if(state.revision!==undefined && (!Number.isInteger(state.revision)||state.revision<0))throw new Error('Revisão inválida.');
  await client.query('BEGIN');
  const {rows}=await client.query("SELECT state FROM platform_events WHERE id='principal' FOR UPDATE");
  if(rows[0].state.guests.length || rows[0].state.managers.length || rows[0].state.revision) throw new Error('Destino já contém dados. Importação cancelada para evitar sobrescrita.');
  state.history ||= [];state.revision ||= 0;state.eventTitle ||= 'Evento Grupo GPS';
  await client.query("UPDATE platform_events SET state=$1,updated_at=now() WHERE id='principal'",[JSON.stringify(state)]);
  await client.query("INSERT INTO platform_audit(action,details) VALUES('event.import',$1)",[JSON.stringify({guests:state.guests.length,managers:state.managers.length})]);
  await client.query('COMMIT');console.log('Lista de presença importada.');
}catch(e){await client.query('ROLLBACK');console.error(e.message);process.exitCode=1;}finally{client.release();await pool.end();}
