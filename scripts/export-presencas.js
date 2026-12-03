import '../src/config/env.js';
import pool from '../src/config/db.js';
import { writeFile } from 'node:fs/promises';
try{
 if(!process.argv[2])throw new Error('Informe um arquivo novo de destino.');
 const {rows}=await pool.query("SELECT state FROM platform_events WHERE id='principal'");
 if(!rows.length)throw new Error('Evento não encontrado.');
 await writeFile(process.argv[2],JSON.stringify(rows[0].state,null,2)+'\n',{flag:'wx',mode:0o600});
 console.log('Lista de presença exportada no formato compatível com o backend anterior.');
}catch(e){console.error(e.message);process.exitCode=1;}finally{await pool.end();}
