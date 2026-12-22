import './config/env.js';
import {limparPiloto} from './modules/seguranca/piloto.js';
import {iniciarSSMA} from './modules/seguranca/alertas.js';
import app from './app.js';
import pool from './config/db.js';
import { validateConfig } from './config/validate.js';
import {fecharWhatsAppWeb,iniciarWhatsAppWeb} from './modules/regulatorio/whatsapp-web.js';
import {iniciarAvisos} from './modules/regulatorio/avisos.js';
import {invalidarSala,salaWhatsApp} from './modules/regulatorio/sala-outlook.js';
import {fecharOutlook} from './modules/regulatorio/outlook-web.js';
validateConfig();
await invalidarSala();
await salaWhatsApp.invalidarSala();
await pool.query('SELECT 1 FROM platform_users LIMIT 1');
// Limpeza do piloto de 22/12/2026, condicionada ao ambiente e aos dados originais.
if(process.env.NODE_ENV==='production'&&process.env.DB_NAME==='qualidade_producao'&&
  process.env.NC_LINK_BASE_URL?.replace(/\/$/,'')==='https://projetosqualidade.site'){
  try{console.info('[SSMA]',await limparPiloto(pool,true));}
  catch(e){console.error('[SSMA] Limpeza não confirmada',e.code||e.name);}
}
const server=app.listen(Number(process.env.PORT || 3000),()=>console.log('API da plataforma iniciada.'));
iniciarWhatsAppWeb();
const pararSSMA=iniciarSSMA();
const pararAvisos=iniciarAvisos();
server.requestTimeout=20*60*1000;
for(const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>server.close(async()=>{pararSSMA();await pararAvisos();await fecharWhatsAppWeb();await fecharOutlook();await pool.end();process.exit(0);}));
