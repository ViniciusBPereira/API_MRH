import './config/env.js';
import {migrate} from './platform/migrate.js';
import {iniciarAgendaRH} from './modules/rh/agenda.js';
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
await migrate(pool,{somenteContas:true});
// Atualiza somente o SSMA já instalado. Os outros módulos não dependem dessa migração.
try{await migrate(pool,{somenteGerentes:true});}
catch(e){console.error('[SSMA] Confira a migração 021 com npm run migrate.',e.code||e.name);}
let pararRH=async()=>{};
try{
  await migrate(pool,{somenteRH:true});
  pararRH=iniciarAgendaRH(pool);
}
catch(e){console.error('[RH] Confira as migrações 022, 023, 024 e 026 com npm run migrate.',e.code||e.name);}
const server=app.listen(Number(process.env.PORT || 3000),()=>console.log('API da plataforma iniciada.'));
iniciarWhatsAppWeb();
const pararSSMA=iniciarSSMA();
const pararAvisos=iniciarAvisos();
server.requestTimeout=20*60*1000;
for(const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>server.close(async()=>{pararSSMA();await Promise.all([pararRH(),pararAvisos()]);await fecharWhatsAppWeb();await fecharOutlook();await pool.end();process.exit(0);}));
