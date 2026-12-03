import '../src/config/env.js';
import pool from '../src/config/db.js';
import { migrate } from '../src/platform/migrate.js';
try{await migrate(pool);console.log('Migrações concluídas.');}catch(e){console.error(e.message);process.exitCode=1;}finally{await pool.end();}
