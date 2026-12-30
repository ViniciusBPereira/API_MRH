import {randomUUID} from 'node:crypto';
import {Router} from 'express';
import pool from '../../config/db.js';
import {permit} from '../../platform/auth.js';
import {enviarSessao,iniciarBusca,lerBusca} from './busca.js';
import {hasPermission} from '../../platform/catalog.js';
import {iniciarFila,liberarInterrompidos,trabalhando} from './fila.js';

export const asos=Router();
const operar=permit('asos','operar'),configurar=permit('asos','configurar');
const erro=(res,status,mensagem)=>res.status(status).json({mensagem});
const uuid=v=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const email=/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const arquivo=/^ASOs - [^\\/:*?"<>|\r\n]{1,120}\.xlsx$/;
const linha=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\r\n\0]/.test(v);

async function transacao(fn){
  const db=await pool.connect();
  try{await db.query('BEGIN');const r=await fn(db);await db.query('COMMIT');return r;}
  catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}

asos.use(permit('asos'));

asos.get('/gerentes',async(_req,res)=>{
  res.json((await pool.query('SELECT cr,gerente,email FROM aso_gerentes ORDER BY cr')).rows);
});

asos.put('/gerentes',configurar,async(req,res)=>{
  const {linhas}=req.body;
  if(!Array.isArray(linhas)||!linhas.length||linhas.length>25000)return erro(res,400,'A base precisa ter de 1 a 25.000 CRs.');
  const vistos=new Set();
  for(const l of linhas){
    if(!linha(l?.cr,40)||!linha(l.gerente,160)||typeof l.email!=='string'||(l.email&&!email.test(l.email))||vistos.has(l.cr))
      return erro(res,400,'Confira a base. Há CR repetido, gerente vazio ou e-mail inválido'+(l?.cr?' no CR '+String(l.cr).slice(0,40):'')+'.');
    vistos.add(l.cr);
  }
  await transacao(async db=>{
    await db.query('DELETE FROM aso_gerentes');
    await db.query(`INSERT INTO aso_gerentes(cr,gerente,email)
      SELECT cr,gerente,email FROM jsonb_to_recordset($1::jsonb) AS x(cr text,gerente text,email text)`,[JSON.stringify(linhas)]);
  });
  res.json({total:linhas.length});
});

async function ultimoLote(){
  const {rows:[lote]}=await pool.query(`SELECT l.id,l.criado_em,l.modo,l.aviso,u.nome AS usuario FROM aso_lotes l
    JOIN platform_users u ON u.id=l.usuario_id ORDER BY l.criado_em DESC LIMIT 1`);
  if(!lote)return null;
  const {rows}=await pool.query(`SELECT id,gerente,email,estado,detalhe,arquivo IS NOT NULL AS tem_arquivo
    FROM aso_rascunhos WHERE lote_id=$1 ORDER BY posicao`,[lote.id]);
  return {...lote,rascunhos:rows,trabalhando:trabalhando()};
}

asos.post('/smartvc',operar,(req,res)=>{
  if(!iniciarBusca(req.user.id))return erro(res,409,'Já existe uma busca no SmartVC em andamento.');
  res.status(202).json({estado:'buscando'});
});
asos.get('/smartvc',operar,async(req,res)=>res.json(await lerBusca(req.user.id)));

asos.post('/smartvc/sessao',configurar,async(req,res)=>{
  const {itens}=req.body;
  if(!Array.isArray(itens)||!itens.length||itens.length>40||!itens.every(i=>linha(i?.name,100)&&typeof i.value==='string'&&i.value.length<=20000)||
    !itens.some(i=>i.name==='refreshToken'&&i.value))return erro(res,400,'O arquivo não tem um login do SmartVC. Entre de novo e envie o arquivo novo.');
  const r=await enviarSessao(itens.map(({name,value})=>({name,value})));
  if(r.estado!=='ok')return erro(res,409,r.mensagem);
  res.json({estado:'ok'});
});

asos.get('/lote',async(_req,res)=>res.json(await ultimoLote()));

asos.post('/lotes',operar,async(req,res)=>{
  const {rascunhos,modo='rascunho',repetir}=req.body;
  if(!['rascunho','enviar'].includes(modo))return erro(res,400,'Escolha criar rascunhos ou enviar.');
  if(modo==='enviar'&&!hasPermission(req.user,'asos','enviar'))return erro(res,403,'Você não tem permissão para enviar os e-mails.');
  if(!Array.isArray(rascunhos)||!rascunhos.length||rascunhos.length>300)return erro(res,400,'Selecione de 1 a 300 gerentes.');
  const itens=[];
  for(const r of rascunhos){
    const bytes=typeof r?.base64==='string'&&r.base64.startsWith('UEsDB')?Buffer.from(r.base64,'base64'):null;
    if(!linha(r?.gerente,160)||typeof r.email!=='string'||(r.email&&!email.test(r.email))||!linha(r.assunto,250)||
      typeof r.texto!=='string'||!r.texto.trim()||r.texto.length>5000||!arquivo.test(r.arquivo||'')||!bytes||bytes.length>2*1024*1024)
      return erro(res,400,'Os dados de um dos gerentes são inválidos. Gere as planilhas de novo.');
    if(modo==='enviar'&&/NÃO ENVIAR/i.test(r.assunto))return erro(res,400,'O assunto diz "NÃO ENVIAR". Crie como rascunho.');
    itens.push({...r,bytes});
  }
  if(modo==='enviar'&&!repetir){
    const {rows}=await pool.query(`SELECT DISTINCT gerente FROM aso_rascunhos WHERE estado IN ('enviado','incerto')
      AND atualizado_em>now()-interval '20 hours' AND assunto=ANY($1::text[]) ORDER BY gerente`,[itens.map(i=>i.assunto)]);
    if(rows.length)return res.status(409).json({repetidos:rows.map(r=>r.gerente),mensagem:'Já houve envio recente para '+rows.length+' gerente(s).'});
  }
  await liberarInterrompidos();
  const aberto=await transacao(async db=>{
    await db.query('LOCK TABLE aso_lotes IN EXCLUSIVE MODE');
    if((await db.query("SELECT 1 FROM aso_rascunhos WHERE estado IN ('pendente','criando') LIMIT 1")).rows.length)return true;
    await db.query("UPDATE aso_rascunhos SET arquivo=NULL WHERE arquivo IS NOT NULL");
    const id=randomUUID();
    await db.query('INSERT INTO aso_lotes(id,usuario_id,modo) VALUES($1,$2,$3)',[id,req.user.id,modo]);
    for(const [i,r] of itens.entries())await db.query(`INSERT INTO aso_rascunhos(id,lote_id,posicao,gerente,email,assunto,texto,arquivo_nome,arquivo)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[randomUUID(),id,i,r.gerente,r.email,r.assunto,r.texto,r.arquivo,r.bytes]);
    return false;
  });
  if(aberto)return erro(res,409,'Ainda há rascunhos na fila. Aguarde terminar ou pare a fila antes de criar outros.');
  iniciarFila();
  res.status(201).json(await ultimoLote());
});

asos.post('/continuar',operar,async(_req,res)=>{
  await pool.query('UPDATE aso_lotes SET aviso=NULL WHERE aviso IS NOT NULL');
  iniciarFila();
  res.json(await ultimoLote());
});

// Termina o e-mail que já começou e guarda os outros, com as planilhas, até alguém continuar.
asos.post('/pausar',operar,async(req,res)=>{
  await pool.query(`UPDATE aso_lotes l SET aviso=$1 WHERE aviso IS NULL
    AND EXISTS(SELECT 1 FROM aso_rascunhos r WHERE r.lote_id=l.id AND r.estado='pendente')`,['Pausado por '+req.user.nome+'.']);
  res.json(await ultimoLote());
});

// Cancela de vez o que falta.
asos.post('/parar',operar,async(_req,res)=>{
  await liberarInterrompidos();
  await pool.query("UPDATE aso_rascunhos SET estado='cancelado',arquivo=NULL,atualizado_em=now() WHERE estado='pendente'");
  await pool.query('UPDATE aso_lotes SET aviso=NULL WHERE aviso IS NOT NULL');
  res.json(await ultimoLote());
});

// Só os que deram erro. Enviados, incertos e cancelados não voltam para a fila.
asos.post('/repetir-erros',operar,async(_req,res)=>{
  const {rows}=await pool.query(`UPDATE aso_rascunhos SET estado='pendente',detalhe=NULL,atualizado_em=now()
    WHERE estado='erro' AND arquivo IS NOT NULL RETURNING id`);
  if(!rows.length)return erro(res,409,'Não há erros para retomar. Busque de novo no SmartVC.');
  await pool.query('UPDATE aso_lotes SET aviso=NULL WHERE aviso IS NOT NULL');
  iniciarFila();
  res.json(await ultimoLote());
});

asos.post('/rascunhos/:id/repetir',operar,async(req,res)=>{
  if(!uuid(req.params.id))return erro(res,404,'Rascunho não encontrado.');
  const {rows}=await pool.query(`UPDATE aso_rascunhos SET estado='pendente',detalhe=NULL,atualizado_em=now()
    WHERE id=$1 AND estado='erro' AND arquivo IS NOT NULL RETURNING id`,[req.params.id]);
  if(!rows.length)return erro(res,409,'Este rascunho não pode ser repetido. Gere as planilhas de novo.');
  iniciarFila();
  res.json(await ultimoLote());
});

export const limparArquivosAsos=()=>pool.query(`UPDATE aso_rascunhos SET arquivo=NULL,
  estado=CASE WHEN estado='pendente' THEN 'cancelado' ELSE estado END
  WHERE arquivo IS NOT NULL AND estado<>'criando' AND atualizado_em<now()-interval '7 days'`);
