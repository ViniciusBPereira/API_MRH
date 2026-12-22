import pool from '../src/config/db.js';
import {limparPiloto} from '../src/modules/seguranca/piloto.js';
try{console.log(await limparPiloto(pool,process.argv[2]==='--aplicar'));}
catch(e){console.error('Falha na limpeza do piloto',e.code||e.name);process.exitCode=1;}
finally{await pool.end();}
