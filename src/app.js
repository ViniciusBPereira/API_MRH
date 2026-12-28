import {asos,limparArquivosAsos} from './modules/asos/routes.js';
import {rh,entrevistas} from './modules/rh/routes.js';
import {publico,ssma} from './modules/seguranca/routes.js';
import { igesp } from './modules/igesp/routes.js';
import {regulatorios} from './modules/regulatorio/routes.js';
import {tratativasOperacao} from './modules/regulatorio/links.js';
import { cleanupReviews } from './modules/automations/review.routes.js';
import { expirePreviews } from './modules/automations/monitor.routes.js';
import express from 'express';
import cors from 'cors';
import { automations } from './modules/automations/routes.js';
import { agentRoutes } from './modules/automations/agent.routes.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { router } from './platform/routes.js';
import { authenticate, permit } from './platform/auth.js';
import { presence } from './modules/eventos/controller.js';
import pool from './config/db.js';
import rondas from './modules/rondasCorp/module/rondasCorpExport.routes.js';
import contracts from './modules/radarbp/contract.routes.js';
import visits from './modules/radarbp/visit.routes.js';
import tracking from './modules/radarbp/tracking.routes.js';
import actions from './modules/radarbp/action.routes.js';
import punctual from './modules/radarbp/punctual-action.routes.js';
const app=express();
app.disable('x-powered-by');
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 0));
const origins=(process.env.CORS_ORIGINS || 'http://localhost:5173').split(',').map(v=>v.trim());
app.use(cors({origin(origin,cb){cb(null,!origin || origins.includes(origin));},exposedHeaders:['Content-Disposition']}));
app.use((req,res,next)=>{res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-store'});next();});
// Um lote leva a planilha de até 300 gerentes. Só quem pode operar os ASOs passa do limite geral.
app.post('/api/asos/lotes',authenticate,permit('asos','operar'),express.json({limit:'32mb'}));
app.use(express.json({limit:'4mb'}));
app.use((req,res,next)=>{if(['POST','PUT','PATCH'].includes(req.method)&&req.is('application/json')&&(!req.body||typeof req.body!=='object'||Array.isArray(req.body)))return res.status(400).json({mensagem:'Envie um objeto JSON.'});next();});
app.get('/api/health',(_req,res)=>res.json({status:'ok'}));
app.get('/api/ready',async(_req,res)=>{try{await pool.query('SELECT 1 FROM platform_users LIMIT 1');res.json({status:'ready'});}catch{res.status(503).json({status:'unavailable'});}});
app.use('/api/automation-agent',agentRoutes);
app.use('/api/tratativas-operacao',tratativasOperacao);
app.use('/api/ssma-publico',publico);
app.use('/api/entrevista',entrevistas);
app.use('/api',router);
app.use('/api/rh',rh);
app.use('/api/seguranca',ssma);
app.use('/api/asos',asos);
app.use('/api/regulatorio/igesp',igesp);
app.use('/api/regulatorio',regulatorios);
app.use('/api/automations',automations);
// The platform router authenticates every route below, including unknown paths.
app.use('/api/rondas',permit('rondas'),(req,res,next)=>req.path.startsWith('/export')?permit('rondas','export')(req,res,next):next(),rondas);
const eventActions={listar:'view',definirPresenca:'checkin',enviarWhatsappGerente:'checkin',registrarWhatsappAberto:'checkin',adicionarConvidado:'manage',adicionarConvidadosLote:'manage',importarConvidadosPlanilha:'manage',editarConvidado:'manage',excluirConvidado:'manage',adicionarGerente:'manage',editarGerente:'manage',excluirGerente:'manage',editarEvento:'manage'};
app.post('/api/eventos/presencas',permit('eventos'),(req,res,next)=>{
  const feature=eventActions[req.body.acao];
  if(!feature) return res.status(400).json({mensagem:'Ação desconhecida.'});
  return permit('eventos',feature)(req,res,next);
},presence);
app.get('/api/eventos/export/csv',permit('eventos','export'),async(req,res)=>{
  const {rows}=await pool.query("SELECT state FROM platform_events WHERE id='principal'");
  const state=rows[0].state;
  const managers=Object.fromEntries(state.managers.map(m=>[m.id,m.name]));
  const lines=[['Nome','Categoria','Empresa / Área','Gerente','Presença','Chegada'],...state.guests.map(g=>[g.name,g.group==='cliente'?'Cliente':'Interno',g.clientGroup||g.detail||'',managers[g.managerId]||'',g.arrivedAt?'Presente':'Pendente',g.arrivedAt||''])];
  const cell=v=>{const value=String(v??'');return '"'+(/^[=+@\-\t\r]/.test(value)?"'"+value:value).replaceAll('"','""')+'"';};
  res.set({'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="presencas-evento.csv"'}).send('\ufeff'+lines.map(row=>row.map(cell).join(';')).join('\r\n'));
});
for(const [path,feature,routes] of [['contracts','contracts',contracts],['visits','visits',visits],['tracking','tracking',tracking],['actions','actions',actions],['punctual-actions','punctual',punctual]]){
  app.use(`/api/${path}`,permit('radar360'),(req,res,next)=>['GET','HEAD'].includes(req.method)?next():permit('radar360',feature)(req,res,next),routes);
}
// Attachments are served only through authenticated Radar download endpoints.
if(process.env.SERVE_FRONTEND==='true'){
  const directory=fileURLToPath(new URL('../../frontend/dist/',import.meta.url));
  app.use(express.static(directory));
  app.get(/^\/(?!api(?:\/|$)|uploads(?:\/|$)).*/,(_req,res)=>res.sendFile(path.join(directory,'index.html')));
}
app.use((_req,res)=>res.status(404).json({mensagem:'Rota não encontrada.'}));
app.use((err,_req,res,_next)=>{
  if(err.name==='MulterError')return res.status(400).json({mensagem:_req.originalUrl.startsWith('/api/automations')?'Envie um ZIP de até 1 GB.':'Upload inválido. Limite de 10 arquivos, com até 10 MB cada.'});
  if(err.type==='entity.parse.failed') return res.status(400).json({mensagem:'JSON inválido.'});
  if(err.type==='entity.too.large') return res.status(413).json({mensagem:'Conteúdo excede o limite permitido.'});
  console.error('[API]',err.code || err.name);
  res.status(500).json({mensagem:'Não foi possível concluir a operação. Tente novamente.'});
});
const maintenance=setInterval(()=>Promise.allSettled([cleanupReviews(),expirePreviews(),limparArquivosAsos()]).then(results=>{if(results.some(r=>r.status==='rejected'))console.error('[automations] Manutenção temporária pendente.');}),60000);
maintenance.unref();
export default app;
