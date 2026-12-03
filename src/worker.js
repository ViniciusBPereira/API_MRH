import './config/env.js';
import pool from './config/db.js';
import corpPool from './config/corpDb.js';
import { sincronizarRondasCorp } from './modules/rondasCorp/module/rondasCorp.service.js';
let stopped=false;
for(const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>{stopped=true;});
while(!stopped){
  const client=await pool.connect();let locked=false;
  try{
    const result=await client.query('SELECT pg_try_advisory_lock(701903) AS locked');locked=result.rows[0].locked;
    if(locked) await sincronizarRondasCorp();
    await client.query('DELETE FROM platform_sessions WHERE expires_at<now()');
    await client.query('DELETE FROM platform_rate_limits WHERE reset_at<now()');
  }catch(e){console.error('[Rondas sync]',e.message);}
  finally{if(locked)await client.query('SELECT pg_advisory_unlock(701903)');client.release();}
  for(let i=0;i<300 && !stopped;i++)await new Promise(resolve=>setTimeout(resolve,1000));
}
await Promise.all([pool.end(),corpPool.end()]);
