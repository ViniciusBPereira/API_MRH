import './config/env.js';
import app from './app.js';
import pool from './config/db.js';
import { validateConfig } from './config/validate.js';
validateConfig();
await pool.query('SELECT 1 FROM platform_users LIMIT 1');
const server=app.listen(Number(process.env.PORT || 3000),()=>console.log('API da plataforma iniciada.'));
server.requestTimeout=20*60*1000;
for(const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>server.close(async()=>{await pool.end();process.exit(0);}));
