import {gerarPdf} from './relatorio.js';
import {Router} from 'express';
import multer from 'multer';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import pool from '../../config/db.js';
import {permit} from '../../platform/auth.js';
import {validarEvidencia} from '../regulatorio/anexos.js';
import {gruposWhatsAppWeb} from '../regulatorio/whatsapp-web.js';
import {relato,tratar,limpar,momento,saudes,validacao,etapas,tipos,medidas} from './fluxo.js';
import {link,processar} from './alertas.js';

export const publico=Router(),ssma=Router();
const editar=permit('seguranca','tratar'),configurar=permit('seguranca','configurar');
const erro=(res,status,mensagem)=>res.status(status).json({mensagem});
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const chave=()=>randomBytes(32).toString('hex');
const hash=v=>createHash('sha256').update(v).digest('hex');
const dadosConfig=async()=>(await pool.query('SELECT dados FROM ssma_config WHERE id=1')).rows[0].dados;
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:8*1024*1024,files:1,fields:26,fieldSize:15000}}).single('arquivo');
const arquivo=(req,res,next)=>upload(req,res,e=>e?erro(res,400,'Envie um arquivo de até 8 MB.'):next());
async function transacao(fn){
  const db=await pool.connect();
  try{await db.query('BEGIN');const r=await fn(db);await db.query('COMMIT');return r;}
  catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
async function anexar(db,id,tipo,file){
  const a=validarEvidencia(file);
  if(!a||(tipo==='Foto do local'&&!a.mime.startsWith('image/')))validacao('Confira o formato do arquivo. Use JPG ou PNG para fotos.');
  await db.query('INSERT INTO ssma_anexos(id,acidente,tipo,mime,arquivo) VALUES($1,$2,$3,$4,$5)',[randomUUID(),id,tipo,a.mime,a.arquivo]);
}
publico.use(async(req,res,next)=>{
  const {rows}=await pool.query(`INSERT INTO platform_rate_limits(key,count,reset_at) VALUES($1,1,now()+interval '15 minutes')
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN platform_rate_limits.reset_at<now() THEN 1 ELSE platform_rate_limits.count+1 END,
    reset_at=CASE WHEN platform_rate_limits.reset_at<now() THEN now()+interval '15 minutes' ELSE platform_rate_limits.reset_at END RETURNING count`,['ssma:'+req.ip]);
  if(rows[0].count>90)return erro(res,429,'Muitas tentativas. Avise o SSMA diretamente.');
  next();
});
publico.post('/saude',async(req,res)=>{
  const b=req.body||{};
  if(!/^[a-f0-9]{64}$/.test(b.acesso||'')||!saudes.includes(b.saude))return erro(res,400,'Confira seu link de acompanhamento.');
  const evento={quando:new Date(),acao:'Atualização da liderança',saude:b.saude,nota:limpar(b.nota,800)};
  const r=await pool.query(`UPDATE ssma_acidentes SET tratamento=tratamento||$2::jsonb,historico=historico||$3::jsonb,revisao=revisao+1
    WHERE acesso=$1 AND encerrado IS NULL`,[hash(b.acesso),JSON.stringify({saude:b.saude}),JSON.stringify([evento])]);
  if(!r.rowCount)return erro(res,404,'Link inválido ou caso encerrado.');
  res.sendStatus(204);
});
async function convite(req,res,next){
  const c=await dadosConfig();
  if(!c.ativo||!c.chave||req.get('X-SSMA-Link')!==c.chave)return erro(res,403,'Link indisponível. Solicite o link atualizado ao SSMA.');
  next();
}
publico.get('/crs',convite,async(req,res)=>{
  const termo=limpar(req.query.q,40).toUpperCase();
  const {rows}=await pool.query(`SELECT cr FROM ssma_gerentes WHERE strpos(cr,$1)>0
    ORDER BY (cr=$1) DESC, (strpos(cr,$1)=1) DESC, cr LIMIT 25`,[termo]);
  res.json({crs:rows.map(r=>r.cr)});
});
publico.post('/cadastro',convite,async(req,res)=>{
  const nome=limpar(req.body?.nome),telefone=limpar(req.body?.telefone,20).replace(/\D/g,'');
  if(nome.length<3||!/^(55)?\d{10,11}$/.test(telefone))return erro(res,400,'Informe seu nome e telefone com DDD.');
  const id=randomUUID();
  await pool.query('INSERT INTO ssma_lideres(id,nome,telefone) VALUES($1,$2,$3)',[id,nome,telefone]);
  res.status(201).json({id});
});
publico.post('/comunicar',convite,arquivo,async(req,res)=>{
  const b=req.body||{};
  if(!uuid(b.liderId)||!uuid(b.pedido)||!/^([0-9a-f]{64})$/.test(b.acesso||''))return erro(res,400,'Refaça o cadastro rápido.');
  const {rows:[lider]}=await pool.query("SELECT nome,telefone FROM ssma_lideres WHERE id=$1 AND criado>now()-interval '24 hours'",[b.liderId]);
  if(!lider)return erro(res,403,'Refaça o cadastro rápido.');
  const ocorrido=momento(b.ocorrido),dados=relato({...b,lider:lider.nome,telefone:lider.telefone});
  if(!req.file)dados.semFoto=limpar(b.semFoto,300);
  const protocolo=await transacao(async db=>{
    const {rows:[{dados:config}]}=await db.query('SELECT dados FROM ssma_config WHERE id=1 FOR SHARE');
    if(!config.ativo||!config.chave||config.chave!==req.get('X-SSMA-Link'))validacao('O link mudou. Solicite o link atualizado ao SSMA.');
    const anterior=await db.query('SELECT protocolo FROM ssma_acidentes WHERE id=$1 AND lider_id=$2 AND acesso=$3',[b.pedido,b.liderId,hash(b.acesso)]);
    if(anterior.rowCount)return anterior.rows[0].protocolo;
    dados.cr=dados.cr.toUpperCase();
    const {rows:[gestor]}=await db.query('SELECT gerente,email FROM ssma_gerentes WHERE cr=$1 FOR SHARE',[dados.cr]);
    if(!gestor)validacao('Selecione um CR cadastrado. Se não estiver na lista, avise o SSMA diretamente.');
    dados.gerente=gestor.gerente;
    if(config.avisarGrupo&&config.grupo)dados.grupoAviso=config.grupo;
    const r=await db.query(`INSERT INTO ssma_acidentes(id,lider_id,dados,ocorrido,acesso) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(id) DO NOTHING RETURNING protocolo`,[b.pedido,b.liderId,JSON.stringify(dados),ocorrido,hash(b.acesso)]);
    if(!r.rowCount){
      const repetido=await db.query('SELECT protocolo FROM ssma_acidentes WHERE id=$1 AND lider_id=$2 AND acesso=$3',[b.pedido,b.liderId,hash(b.acesso)]);
      if(!repetido.rowCount)validacao('Identificação de envio inválida.');
      return repetido.rows[0].protocolo;
    }
    if(req.file)await anexar(db,b.pedido,'Foto do local',req.file);
    await db.query("INSERT INTO ssma_alertas(acidente,canal,destino) VALUES($1,'email',$2)",[b.pedido,gestor.email]);
    if(dados.grupoAviso)await db.query("INSERT INTO ssma_alertas(acidente,canal,destino) VALUES($1,'grupo',$2)",[b.pedido,dados.grupoAviso]);
    return r.rows[0].protocolo;
  });
  res.status(201).json({protocolo});
  if(process.env.NODE_ENV!=='test')void processar();
});
ssma.use(permit('seguranca'));
ssma.param('id',(req,res,next,id)=>uuid(id)?next():res.sendStatus(400));
ssma.put('/gerentes',configurar,async(req,res)=>{
  const lista=req.body?.linhas;
  if(!Array.isArray(lista)||!lista.length||lista.length>25000)validacao('Envie de 1 a 25.000 linhas.');
  const vistos=new Set();
  const registros=lista.map((item,i)=>{
    const cr=String(item?.cr??'').trim().toUpperCase();
    const gerente=String(item?.gerente??'').trim(),email=String(item?.email??'').trim();
    if(!/^[A-Z0-9][A-Z0-9 ._/-]{0,39}$/.test(cr)||vistos.has(cr))
      validacao('CR inválido ou repetido no registro '+(i+1)+'.');
    if(!gerente||gerente.length>160||/[\x00-\x1f]/.test(gerente+email)||email.length>254||
      !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email))
      validacao('Confira gerente e e-mail no registro '+(i+1)+'.');
    vistos.add(cr);
    return {cr,gerente,email};
  });
  await transacao(async db=>{
    await db.query('LOCK TABLE ssma_gerentes IN EXCLUSIVE MODE');
    await db.query('DELETE FROM ssma_gerentes');
    await db.query(`INSERT INTO ssma_gerentes SELECT * FROM jsonb_to_recordset($1::jsonb)
      AS r(cr text,gerente text,email text)`,[JSON.stringify(registros)]);
    await db.query("INSERT INTO platform_audit(actor_id,action,details) VALUES($1,'ssma.gerentes',$2)",
      [req.user.id,JSON.stringify({total:lista.length})]);
  });
  res.json({total:lista.length});
});
ssma.get('/config',configurar,async(req,res)=>{
  const c=await dadosConfig();
  const {chave:_,...visiveis}=c;
  const {rows:[{total}]}=await pool.query('SELECT count(*)::int AS total FROM ssma_gerentes');
  res.json({...visiveis,total,link:c.ativo?link(c):''});
});
ssma.get('/grupos',configurar,async(req,res)=>res.json(await gruposWhatsAppWeb(true)));
ssma.put('/config',configurar,async(req,res)=>{
  const anterior=await dadosConfig(),b=req.body||{};
  if('robo' in b||'telefone' in b||'email' in b)validacao('Atualize a página antes de configurar o grupo de técnicos.');
  const c={ativo:b.ativo===true,avisarGrupo:b.avisarGrupo===true,grupo:limpar(b.grupo,90,false),
    chave:anterior.chave&&!b.renovar?anterior.chave:chave(),feriados:limpar(b.feriados,3000,false)};
  if(c.feriados&&c.feriados.split(/[,\s]+/).some(f=>!/^\d{4}-\d{2}-\d{2}$/.test(f)))validacao('Use datas no formato AAAA-MM-DD separadas por espaços.');
  if(c.avisarGrupo&&(!c.ativo||!c.grupo))validacao('Ative o formulário e selecione o grupo que receberá os avisos.');
  if(c.grupo&&!/^\d+(?:-\d+)?@g\.us$/.test(c.grupo))validacao('Selecione um grupo do WhatsApp.');
  if(c.grupo&&c.grupo!==anterior.grupo&&!(await gruposWhatsAppWeb(true)).some(g=>g.id===c.grupo))validacao('Escolha um grupo válido do WhatsApp conectado.');
  if(c.ativo)link(c);
  await transacao(async db=>{
    await db.query('UPDATE ssma_config SET dados=$1,atualizado=now() WHERE id=1',[JSON.stringify(c)]);
    await db.query("INSERT INTO platform_audit(actor_id,action,details) VALUES($1,'ssma.config',$2)",[req.user.id,JSON.stringify({ativo:c.ativo,avisarGrupo:c.avisarGrupo})]);
  });
  res.json({link:c.ativo?link(c):''});
});
ssma.get('/',async(req,res)=>{
  const {rows}=await pool.query(`SELECT a.id,protocolo,criado,ocorrido,etapa,classificado,encerrado,
    dados->>'cliente' cliente,dados->>'cr' cr,dados->>'colaborador' colaborador,dados->>'obito' obito,
    tratamento->>'responsavel' responsavel,tratamento->>'tipo' tipo,tratamento->>'cat' cat,
    tratamento->'concluidas' @> '["Depoimento"]'::jsonb depoimento,tratamento->'aplicaveis' aplicaveis,coalesce(tratamento->>'saude',dados->>'saude') saude,
    historico @> '[{"etapa":"Aguardando complemento"}]'::jsonb complemento,
    (SELECT jsonb_object_agg(canal,estado) FROM ssma_alertas WHERE acidente=a.id) alertas
    FROM ssma_acidentes a ORDER BY criado DESC`);
  res.json({casos:rows,saudes,tipos,etapas,medidas,feriados:(await dadosConfig()).feriados||''});
});
ssma.get('/:id/relatorio.pdf',async(req,res)=>{
  const {rows:[caso]}=await pool.query(`SELECT protocolo,ocorrido,criado,dados,tratamento,historico,etapa,classificado,encerrado
    FROM ssma_acidentes WHERE id=$1`,[req.params.id]);
  if(!caso)return res.sendStatus(404);
  caso.anexos=(await pool.query('SELECT tipo,criado FROM ssma_anexos WHERE acidente=$1 ORDER BY criado',[req.params.id])).rows;
  caso.foto=caso.anexos.some(a=>a.tipo==='Foto do local');
  try{
    const pdf=await gerarPdf(caso,true);
    res.attachment('SSMA-'+caso.protocolo+'-tratativa.pdf').type('application/pdf').send(pdf);
  }catch{return erro(res,503,'Não foi possível gerar o relatório. Verifique o Chromium do Backend.');}
});
ssma.get('/:id/alertas',async(req,res)=>{
  const {rows}=await pool.query('SELECT canal,estado,detalhe,tentativas,atualizado FROM ssma_alertas WHERE acidente=$1',[req.params.id]);
  res.json(rows);
});
ssma.get('/:id',async(req,res)=>{
  const {rows:[caso]}=await pool.query(`SELECT id,protocolo,criado,ocorrido,dados,tratamento,etapa,historico,revisao,classificado,encerrado
    FROM ssma_acidentes WHERE id=$1`,[req.params.id]);
  if(!caso)return res.sendStatus(404);
  delete caso.dados.grupoAviso;
  caso.anexos=(await pool.query('SELECT id,tipo,criado,mime FROM ssma_anexos WHERE acidente=$1 ORDER BY criado',[caso.id])).rows;
  caso.alertas=(await pool.query('SELECT canal,estado,detalhe,tentativas,atualizado FROM ssma_alertas WHERE acidente=$1',[caso.id])).rows;
  res.json(caso);
});
ssma.put('/:id',editar,async(req,res)=>{
  const {rows:[caso]}=await pool.query('SELECT * FROM ssma_acidentes WHERE id=$1',[req.params.id]);
  if(!caso)return res.sendStatus(404);
  const dados=tratar(req.body,caso);
  const evento={...dados,quando:new Date(),autor:req.user.nome,acao:'Tratativa do SSMA'};
  const r=await pool.query(`UPDATE ssma_acidentes SET etapa=$2,tratamento=$3,historico=historico||$4::jsonb,
    classificado=CASE WHEN $5 THEN coalesce(classificado,now()) ELSE classificado END,
    encerrado=CASE WHEN $2='Encerrado' THEN coalesce(encerrado,now()) ELSE NULL END,
    revisao=revisao+1 WHERE id=$1 AND revisao=$6`,
    [caso.id,dados.etapa,JSON.stringify(dados),JSON.stringify([evento]),Boolean(dados.tipo),req.body.revisao]);
  if(!r.rowCount)return erro(res,409,'O caso mudou. Abra novamente antes de salvar.');
  res.sendStatus(204);
});
ssma.post('/:id/reenviar',editar,async(req,res)=>{
  if(!['grupo','email'].includes(req.body?.canal))return res.sendStatus(400);
  const r=await pool.query("UPDATE ssma_alertas SET estado='Pendente',atualizado=now(),detalhe='' WHERE acidente=$1 AND canal=$2 AND estado='Revisar'",[req.params.id,req.body?.canal]);
  if(!r.rowCount)return res.sendStatus(409);
  res.sendStatus(202);
  void processar();
});
ssma.post('/:id/anexos',editar,arquivo,async(req,res)=>{
  if(!medidas.includes(req.body?.tipo))validacao('Selecione a tratativa do documento.');
  await anexar(pool,req.params.id,req.body.tipo,req.file);
  res.sendStatus(201);
});
ssma.get('/:id/anexos/:anexo',async(req,res)=>{
  if(!uuid(req.params.anexo))return res.sendStatus(400);
  const {rows:[a]}=await pool.query('SELECT mime,arquivo FROM ssma_anexos WHERE acidente=$1 AND id=$2',[req.params.id,req.params.anexo]);
  if(!a)return res.sendStatus(404);
  res.attachment('evidencia.'+a.mime.split('/')[1]).type(a.mime).send(Buffer.from(a.arquivo));
});
for(const router of [publico,ssma])router.use((e,req,res,next)=>{
  if(e.grupos)return erro(res,503,e.message);
  if(e.validacao)return erro(res,400,e.message);
  if(e.code==='42P01')return erro(res,503,'Atualize o banco do Backend com npm run migrate.');
  next(e);
});
