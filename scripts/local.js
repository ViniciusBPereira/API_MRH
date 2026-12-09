import { existsSync,mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes,randomUUID } from 'node:crypto';
import net from 'node:net';
import bcrypt from 'bcryptjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const storage=path.resolve(process.env.LOCAL_STORAGE||path.join(root,'.local'));mkdirSync(storage,{recursive:true});
const port=Number(process.env.LOCAL_PORT||8080);
if(!existsSync(path.resolve(root,'../frontend/dist/index.html')))throw new Error('Compile o frontend primeiro: npm run build.');
await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',()=>reject(new Error(`Porta ${port} ocupada. Feche a execução anterior.`)));s.listen(port,'127.0.0.1',()=>s.close(resolve));});
const secretFile=path.join(storage,'session-secret');
if(!existsSync(secretFile))writeFileSync(secretFile,randomBytes(48).toString('hex'),{mode:0o600});
Object.assign(process.env,{NODE_ENV:'development',JWT_SECRET:readFileSync(secretFile,'utf8'),PORT:String(port),HOST:'127.0.0.1',SERVE_FRONTEND:'true',TRUST_PROXY_HOPS:'0',CORS_ORIGINS:`http://127.0.0.1:${port},http://localhost:${port}`,TZ:'America/Sao_Paulo'});
process.chdir(storage);
// No TCP database, production credentials, VPN, or Docker required for local review.
const {localDatabase}=await import('../dev/database.js');
const pool=await localDatabase(path.join(storage,'database'));
let server,stopping=false,stopAgent=async()=>{};
const {fecharWhatsAppWeb}=await import('../src/modules/regulatorio/whatsapp-web.js');
const {fecharOutlook}=await import('../src/modules/regulatorio/outlook-web.js');
async function stop(code=0){if(stopping)return;stopping=true;await stopAgent();if(server)await new Promise(r=>server.close(r));await fecharWhatsAppWeb();await fecharOutlook();await pool.end();process.exit(typeof code==='number'?code:0);}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
if(process.env.LOCAL_MANAGED==='1'){process.stdin.resume();process.stdin.once('data',()=>stop());process.stdin.once('end',()=>stop());}
try{
 if(!(await pool.query("SELECT to_regclass('public.contracts') AS name")).rows[0].name){
   const client=await pool.connect();try{await client.query('BEGIN');await client.query(readFileSync(path.join(root,'dev/schema.sql'),'utf8'));await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 }
 const {migrate}=await import('../src/platform/migrate.js');await migrate(pool);
 const credentialsFile=path.join(storage,'ACESSO-LOCAL.txt');
 if(!(await pool.query("SELECT id FROM platform_users WHERE email='admin@local.test'")).rowCount){
   const password=randomBytes(14).toString('base64url');
   await pool.query("INSERT INTO platform_users(id,nome,email,senha_hash,ativo,role,cr) VALUES($1,'Administrador local','admin@local.test',$2,true,'admin','91826')",[randomUUID(),await bcrypt.hash(password,12)]);
   writeFileSync(credentialsFile,`Somente ambiente local\nE-mail: admin@local.test\nSenha inicial: ${password}\nSe alterar a senha na interface, este arquivo não será atualizado.\n`,{mode:0o600});
 }
 const {default:app}=await import('../src/app.js');
 server=app.listen(port,'127.0.0.1',()=>{console.log(`\nPlataforma local: http://127.0.0.1:${port}\nBanco PostgreSQL incorporado (PGlite). Dados em backend/.local. Ctrl+C encerra.\n`);if(existsSync(credentialsFile))console.log(readFileSync(credentialsFile,'utf8'));});
 server.requestTimeout=20*60*1000;
 const {startLocalAgent}=await import('../dev/local-agent.js');stopAgent=await startLocalAgent(pool,storage,root,port);
}catch(error){console.error(error);await stop(1);}
