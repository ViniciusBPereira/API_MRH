import { PGlite } from '@electric-sql/pglite';
import pool from '../src/config/db.js';
// Local-only single-connection PostgreSQL engine. Gate all queries so a request
// cannot run inside another request's transaction. Production keeps the pg Pool.
export async function localDatabase(directory){
 const database=new PGlite(directory);
 await database.waitReady;
 let tail=Promise.resolve();
 async function acquire(){let unlock;const previous=tail;tail=new Promise(resolve=>{unlock=resolve;});await previous;return unlock;}
 async function raw(sql,params=[]){
   if(!params.length && /;\s*\S/.test(sql.trim().replace(/;$/,''))){const results=await database.exec(sql);const result=results.at(-1)||{rows:[]};return {...result,rowCount:result.affectedRows||result.rows.length};}
   const result=await database.query(sql,params);return {...result,rowCount:result.affectedRows||result.rows.length};
 }
 pool.query=async(sql,params)=>{const release=await acquire();try{return await raw(sql,params);}finally{release();}};
 pool.connect=async()=>{const unlock=await acquire();let released=false;return {query:raw,release(){if(!released){released=true;unlock();}}};};
 pool.end=()=>database.close();
 return pool;
}
