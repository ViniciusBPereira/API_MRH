import { existsSync,readFileSync,writeFileSync,openSync,closeSync } from 'node:fs';
import { randomBytes,randomUUID,createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';

export async function startLocalAgent(pool,storage,root,port){
 if(process.platform!=='win32'||process.env.LOCAL_AGENT_DISABLED==='1')return async()=>{};
 const configPath=path.join(storage,'executor-local.json');
 let config=existsSync(configPath)?JSON.parse(readFileSync(configPath,'utf8')):{id:randomUUID(),token:randomBytes(32).toString('hex')};
 config={...config,url:`http://127.0.0.1:${port}`,mode:'windows',workspace:path.join(storage,'robot-workspaces'),memory_limit_mb:2048,visual_preview:true};
 writeFileSync(configPath,JSON.stringify(config,null,2),{mode:0o600});
 const hash=createHash('sha256').update(config.token).digest('hex');
 await pool.query(`INSERT INTO automation_agents(id,name,platform,token_hash) VALUES($1,'Este computador · Windows local','windows',$2) ON CONFLICT(id) DO NOTHING`,[config.id,hash]);
 const agent=(await pool.query('SELECT enabled,token_hash FROM automation_agents WHERE id=$1',[config.id])).rows[0];
 if(!agent.enabled||agent.token_hash!==hash){console.log('Executor local revogado ou configuração divergente. Confira Executores.');return async()=>{};}
 const folder=path.resolve(root,'../automation-agent');
 const python=process.env.LOCAL_AGENT_PYTHON||path.join(folder,'.venv/Scripts/python.exe');
 async function unavailable(message){
  await pool.query('UPDATE automation_agents SET health=$1,last_seen=null WHERE id=$2',[JSON.stringify({ready:false,checks:[{name:'Inicialização local',ok:false,required:true,message}]}),config.id]);
  console.log('Executor local: '+message);
 }
 if(!existsSync(python)){await unavailable('Execute iniciar-local.ps1 para preparar o Python e iniciar o executor automaticamente.');return async()=>{};}
 const descriptor=openSync(path.join(storage,'executor-local.log'),'a');
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!(/^(JWT_SECRET|API_TOKEN|REGISTER|DB_|CORP_DB_|NC_SMTP_|VAPID_|AUTOMATION_AGENT_TOKEN)/i.test(key))));
 const child=spawn(python,['-u',path.join(folder,'agent.py'),'--config',configPath,'--managed-local'],{cwd:folder,windowsHide:true,stdio:['pipe',descriptor,descriptor],env:{...env,PYTHONIOENCODING:'utf-8',PYTHONUNBUFFERED:'1'}});
 closeSync(descriptor);
 let stopping=false;
 child.once('error',()=>{unavailable('Não foi possível iniciar Python. Execute iniciar-local.ps1 e confira backend/.local/executor-local.log.').catch(()=>{});});
 child.once('exit',()=>{if(!stopping)unavailable('O executor encerrou. Confira backend/.local/executor-local.log e reinicie iniciar-local.ps1.').catch(()=>{});});
 console.log('Executor Windows iniciado automaticamente. Diagnóstico e conexão aparecem em Automatizações > Executores.');
 return async()=>{
  stopping=true;
  if(child.exitCode!==null||!child.pid)return;
  const ended=new Promise(resolve=>child.once('exit',resolve));
  child.stdin.on('error',()=>{});
  child.stdin.end('stop\n');
  await ended;
 };
}
