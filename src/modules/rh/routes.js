import {Router} from 'express';
import {createHmac,randomBytes} from 'node:crypto';
import QRCode from 'qrcode';
import pool from '../../config/db.js';
import {permit} from '../../platform/auth.js';
import {hasPermission} from '../../platform/catalog.js';
import {sincronizarPortal} from './servidor.js';
import {formulario,questoes,validar,tempoExato} from './entrevista.js';
import {rotasContato} from './contatos.js';
import {consultarPainel,indicadores,macro,relatorio} from './painel.js';
import {erro,importar} from './portal.js';

export const rh=Router(),entrevistas=Router();
const hoje="(now() AT TIME ZONE 'America/Sao_Paulo')::date";
const elegivel='NOT bloqueada AND respondido IS NULL AND ultimo_dia<='+hoje;
const ativo=elegivel+' AND ((validade>now() AND convite=$1) OR (expira_geral>now() AND acesso_geral=$1))';
const operar=permit('rh','operar'),sincronizar=permit('rh','sincronizar');

async function limitar(id,max){
  const {rows:[limite]}=await pool.query(`INSERT INTO platform_rate_limits(key,count,reset_at) VALUES($1,1,now()+interval '1 minute')
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN platform_rate_limits.reset_at<now() THEN 1 ELSE platform_rate_limits.count+1 END,
    reset_at=CASE WHEN platform_rate_limits.reset_at<now() THEN now()+interval '1 minute' ELSE platform_rate_limits.reset_at END RETURNING count`,[id]);
  if(limite.count>max)erro('Aguarde um minuto e tente novamente.',429);
}

function normalizarNome(valor){
  return valor.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().replace(/\s+/g,' ').toUpperCase();
}

entrevistas.post('/identificar',async(req,res)=>{
  await limitar('rh-geral:'+req.ip,12);
  const {nome}=req.body||{};
  const indisponivel=()=>erro('Não foi possível abrir a entrevista. Confira seu nome completo ou peça o QR Code individual ao RH.',404);
  if(typeof nome!=='string'||nome.length>200||nome.includes('\0'))indisponivel();
  const completo=normalizarNome(nome);
  if(!completo)indisponivel();
  // A busca é exata. Uma seleção anterior nunca deve abrir outro vínculo.
  const {escolha}=req.body;
  const {rows}=await pool.query(`SELECT mrh,dados FROM rh_entrevistas WHERE ${elegivel}
    AND upper(regexp_replace(normalize(dados->>'nome', NFD),'[\u0300-\u036f]','','g'))=$1
    ORDER BY ultimo_dia DESC,mrh DESC`,[completo]);
  if(!rows.length)indisponivel();
  const opcoes=rows.map(({mrh,dados:{nome,matricula,cr,funcao}})=>({
    nome,matricula,cr,funcao:funcao||'',
    escolha:createHmac('sha256',process.env.JWT_SECRET)
      .update(JSON.stringify(['rh-selecao',mrh,nome,matricula,cr,funcao])).digest('hex')
  }));
  if(escolha===undefined&&rows.length>1)return res.json({opcoes});
  const indice=escolha===undefined?0:opcoes.findIndex(o=>o.escolha===escolha);
  if(indice<0)indisponivel();
  const {mrh,dados}=rows[indice];
  const {rows:[acesso]}=await pool.query(`UPDATE rh_entrevistas SET
    acesso_geral=CASE WHEN expira_geral>now()+interval '15 minutes' AND acesso_geral IS NOT NULL THEN acesso_geral ELSE $3 END,
    expira_geral=now()+interval '30 minutes'
    WHERE mrh=$1 AND dados=$2::jsonb AND ${elegivel}
    RETURNING acesso_geral,dados,ultimo_dia::text AS dia`,[mrh,JSON.stringify(dados),randomBytes(32).toString('hex')]);
  if(!acesso)indisponivel();
  res.json({chave:acesso.acesso_geral,form:formulario(acesso.dados,acesso.dia)});
});

entrevistas.use(async(req,res,next)=>{
  const chave=req.get('X-Entrevista')||'';
  if(!/^[a-f0-9]{64}$/.test(chave))erro('Link inválido ou encerrado.',410);
  await limitar('rh:'+req.ip,120);
  const {rows:[registro]}=await pool.query('SELECT dados,ultimo_dia::text AS dia FROM rh_entrevistas WHERE '+ativo,[chave]);
  if(!registro)erro('Este link já foi usado, expirou ou está indisponível.',410);
  req.entrevista={chave,dados:registro.dados,dia:registro.dia};
  next();
});
entrevistas.get('/',(req,res)=>res.json(formulario(req.entrevista.dados,req.entrevista.dia)));
entrevistas.post('/',async(req,res)=>{
  const {dados,chave}=req.entrevista;
  let respostas;
  try{respostas=validar(dados,req.body?.respostas);}catch(e){erro(e.message);}
  const r=await pool.query('UPDATE rh_entrevistas SET respostas=$2,respondido=now(),convite=NULL,validade=NULL,acesso_geral=NULL,expira_geral=NULL WHERE '+ativo+
    ' AND dados=$3::jsonb',[chave,JSON.stringify(respostas),JSON.stringify(dados)]);
  if(!r.rowCount)erro('O registro foi atualizado ou a entrevista já foi concluída. Reabra o link.',409);
  res.sendStatus(204);
});

rh.use(permit('rh'));
rh.post('/sincronizar',sincronizar,async(req,res)=>{
  const lista=await sincronizarPortal(req.body);
  if(!lista.length)erro('Nenhuma rescisão encontrada no período.');
  res.json(await importar(pool,lista,req.user.id,'Servidor'));
});

rotasContato(rh,pool,operar);
rh.get('/',async(req,res)=>{
  const analise=req.query.visao!=='lista'&&hasPermission(req.user,'rh','respostas');
  const rows=await consultarPainel(pool,req.query,analise);
  const feitas=rows.filter(r=>r.respondido),pendentes=rows.filter(r=>r.status==='Pendente').length;
  const lista=req.query.status?rows.filter(r=>r.status===req.query.status):rows;
  const pagina=Math.max(1,Math.min(Number.parseInt(req.query.pagina)||1,Math.ceil(lista.length/25)));
  const {rows:opcoes}=await pool.query(`SELECT DISTINCT dados->>'cr' cr,dados->>'diretor' diretor,dados->>'gerente' gerente,dados->>'funcao' funcao FROM rh_entrevistas WHERE NOT bloqueada`);
  const {rows:[ultima]}=await pool.query('SELECT criado,origem,gravadas,bloqueadas FROM rh_importacoes ORDER BY id DESC LIMIT 1');
  res.json({semContato:rows.filter(r=>r.status==='Pendente'&&!r.contato).length,pagina,total:lista.length,ultima,opcoes,indicadores:analise?indicadores(feitas):[],macro:analise?macro(rows):undefined,
    resumo:{total:rows.length,feitas:feitas.length,pendentes,futuras:rows.length-pendentes-feitas.length},
    linhas:lista.slice((pagina-1)*25,pagina*25).map(({respostas,...r})=>({...r,tempoCasa:tempoExato(r.dados.admissao,r.dia)}))});
});
rh.post('/relatorio',permit('rh','respostas'),async(req,res)=>{
  const {filtros={},ids}=req.body||{};
  if(!filtros||typeof filtros!=='object'||Array.isArray(filtros))erro('Filtros inválidos.');
  const rows=await consultarPainel(pool,filtros,true,true,ids);
  if(!rows.length)erro('Não há entrevistas respondidas nesta seleção.');
  if(ids&&rows.length!==new Set(ids).size)erro('A seleção mudou. Atualize a lista e selecione novamente.',409);
  res.json(relatorio(rows));
});
rh.get('/:mrh/respostas',permit('rh','respostas'),async(req,res)=>{
  const {rows:[r]}=await pool.query('SELECT respostas FROM rh_entrevistas WHERE mrh=$1 AND NOT bloqueada AND respondido IS NOT NULL',[req.params.mrh]);
  if(!r)erro('Entrevista indisponível.',404);
  res.json(questoes.filter(([k])=>k in r.respostas).map(([k,titulo])=>({id:k,titulo,valor:r.respostas[k]})));
});
function enderecoEntrevista(){
  const url=new URL(process.env.RH_LINK_BASE_URL||process.env.NC_LINK_BASE_URL||'http://localhost:5173');
  if(process.env.NODE_ENV==='production'&&url.protocol!=='https:')erro('Configure a URL HTTPS da plataforma.',503);
  return url.origin+'/entrevista-desligamento';
}
rh.get('/qr-geral',operar,async(req,res)=>{
  const link=enderecoEntrevista();
  res.json({link,qr:await QRCode.toDataURL(link,{width:960,margin:4,errorCorrectionLevel:'M'})});
});
async function conviteIndividual(db,mrh){
  const base=enderecoEntrevista()+'#';
  const {rows:[r]}=await db.query(`UPDATE rh_entrevistas SET
    convite=CASE WHEN validade>now() AND convite IS NOT NULL THEN convite ELSE $2 END,
    validade=CASE WHEN validade>now() AND convite IS NOT NULL THEN validade ELSE now()+interval '30 days' END
    WHERE mrh=$1 AND ${elegivel} RETURNING convite,validade,telefone`,[mrh,randomBytes(32).toString('hex')]);
  if(!r)erro('Esta MRH não está disponível para entrevista.',409);
  return {link:base+r.convite,validade:r.validade,telefone:r.telefone};
}
rh.post('/:mrh/convite',operar,async(req,res)=>{
  const {link,validade}=await conviteIndividual(pool,req.params.mrh);
  res.json({link,validade,qr:await QRCode.toDataURL(link,{width:480,margin:4,errorCorrectionLevel:'M'})});
});

rh.post('/:mrh/whatsapp',operar,async(req,res)=>{
  const db=await pool.connect();
  try{
    await db.query('BEGIN');
    const {link,telefone}=await conviteIndividual(db,req.params.mrh);
    if(!telefone||req.body?.telefone!==undefined&&req.body.telefone!==telefone)
      erro('Confira e salve o número do colaborador antes de abrir o WhatsApp.',409);
    const {rows:[registro]}=await db.query(`INSERT INTO rh_contatos(mrh,usuario,dia,situacao)
      VALUES($1,$2,${hoje},'Tentativa de WhatsApp') RETURNING dia::text,situacao,registrado`,[req.params.mrh,req.user.id]);
    await db.query('COMMIT');
    res.set('Cache-Control','no-store').json({link,telefone,registro:{...registro,nome:req.user.nome}});
  }catch(e){await db.query('ROLLBACK');throw e;}
  finally{db.release();}
});
rh.delete('/:mrh/convite',operar,async(req,res)=>{
  const r=await pool.query('UPDATE rh_entrevistas SET convite=NULL,validade=NULL,acesso_geral=NULL,expira_geral=NULL WHERE mrh=$1 AND convite=$2 AND respondido IS NULL',[req.params.mrh,req.body?.chave]);
  if(!r.rowCount)erro('O convite já mudou ou a entrevista foi concluída.',409);
  res.sendStatus(204);
});
for(const router of [rh,entrevistas])router.use((e,req,res,next)=>{
  if(e.statusRh)return res.status(e.statusRh).json({mensagem:e.message});
  if(e.code==='42P01')return res.status(503).json({mensagem:'Aplique a migração do RH no Backend.'});
  next(e);
});
