import {compartilhada} from './sessao-central.js';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {Router} from 'express';
import multer from 'multer';
import pool from '../../config/db.js';
import {adminOnly,permit} from '../../platform/auth.js';
import {validarEvidencia} from './anexos.js';
import {enviarWhatsAppWeb,webPronto} from './whatsapp-web.js';
import {enviarEmail} from './smtp.js';
import {diagnosticarOutlook,parearOutlook,consultarOutlook,finalizarPareamento,conectarOutlook,enviarEmailOutlook,outlookAtivo,verificarConexaoOutlook} from './outlook-web.js';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const hash=token=>createHash('sha256').update(token).digest('hex');
const upload=multer({storage:multer.memoryStorage(),limits:{
  fileSize:8*1024*1024,files:1,fields:3,parts:5,fieldSize:20000
}}).single('arquivo');

export function baseDoLink(){
  const base=process.env.NC_LINK_BASE_URL || (process.env.CORS_ORIGINS || 'http://localhost:5173').split(',')[0].trim();
  try{
    const url=new URL(base);
    if(!url.username&&!url.password&&(url.protocol==='https:'||url.protocol==='http:'))return url.origin;
  }catch{ /* A mensagem de configuração é exibida no painel. */ }
  return null;
}

function operadorOutlook(req,res,next){
  const operador=process.env.NC_OUTLOOK_OPERATOR_EMAIL||
    (process.env.NODE_ENV==='development'&&process.env.SERVE_FRONTEND==='true'?'admin@local.test':process.env.NC_OUTLOOK_ACCOUNT);
  if(!operador?.trim()||operador.trim().toLowerCase()!==req.user.email?.trim().toLowerCase()){
    return res.status(403).json({mensagem:'A configuração do Outlook está reservada ao responsável pelo envio.'});
  }
  next();
}

function resultadoOutlook(resultado){
  if(!resultado||resultado==='Outlook confirmou o envio.')return resultado;
  if(resultado.startsWith('Envio sem confirmação')){
    return 'O Outlook não confirmou o envio. Consulte o responsável antes de tentar novamente.';
  }
  if(resultado.includes('enviando outra cobrança'))return 'Já existe um envio em andamento. Aguarde e tente novamente.';
  return 'Não foi possível enviar o e-mail. Informe o responsável pelo envio.';
}

export function registrarLinksAuditoria(router){
  router.get('/outlook-web',permit('regulatorio','cobrar'),(_req,res)=>res.json({ativo:outlookAtivo(),...(compartilhada()?{central:true}:{})}));
  const privado=[adminOnly,operadorOutlook,(_req,res,next)=>{res.set('Cache-Control','no-store');next();}];
  function teste(email){
    let depois=0;
    return async(req,res)=>{
      if(!compartilhada())return res.sendStatus(404);
      if(req.body?.confirmar!==true)return res.sendStatus(400);
      if(Date.now()<depois)return res.status(429).json({mensagem:'Aguarde um minuto antes de repetir o teste.'});
      const destino=email?process.env.NC_OUTLOOK_ACCOUNT?.trim():process.env.NC_WHATSAPP_WEB_NUMBER;
      if(!destino||(email?(await consultarOutlook(req.sessionId)).estado!=='conectado':!webPronto())){
        return res.status(409).json({mensagem:'Feche a sala e verifique a conexão antes do teste.'});
      }
      if(Date.now()<depois)return res.sendStatus(429);
      depois=Infinity;
      try{
        const texto='Teste da plataforma MRH para a própria conta em '+new Date().toISOString();
        const mensagem=email?await enviarEmailOutlook(destino,'Teste MRH',texto):(await enviarWhatsAppWeb(destino,texto)).estado;
        res.json({mensagem});
      }finally{depois=Date.now()+60000;}
    };
  }
  let emDiagnostico=false;
  router.post('/outlook-web/diagnosticar',...privado,async(req,res)=>{
    if(!compartilhada())return res.sendStatus(404);
    if(emDiagnostico)return res.status(409).json({mensagem:'Diagnóstico em andamento.'});
    emDiagnostico=true;
    try{res.json(await diagnosticarOutlook());}
    finally{emDiagnostico=false;}
  });
  router.post('/outlook-web/testar',...privado,teste(true));
  router.post('/whatsapp-web/testar',adminOnly,teste(false));
  router.get('/outlook-web/admin',...privado,async(req,res)=>
    res.json(await consultarOutlook(req.sessionId)));
  router.post('/outlook-web/conectar',...privado,async(req,res)=>
    res.json(await conectarOutlook(req.sessionId)));
  router.post('/outlook-web/parear',...privado,async(req,res)=>
    res.json(await parearOutlook(req.sessionId)));
  router.post('/outlook-web/finalizar',...privado,async(req,res)=>
    res.json(await finalizarPareamento(req.sessionId,req.body?.cancelar===true)));
  router.post('/outlook-web/verificar',...privado,async(req,res)=>
    res.json(await verificarConexaoOutlook(req.body?.manual===true)));
  router.post('/auditorias/:id/link',permit('regulatorio','cobrar'),async(req,res)=>{
    const {pedido,email='',whatsapp='',modoEmail:canal='smtp'}=req.body??{};
    const modoEmail=compartilhada()?'outlook-web':canal;
    if(!uuid.test(pedido??'')||typeof email!=='string'||typeof whatsapp!=='string'||
      !['smtp','outlook-web'].includes(modoEmail)||
      (email&&(email.length>254||!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email)))||
      (whatsapp&&!/^[1-9]\d{9,14}$/.test(whatsapp))){
      return res.status(400).json({mensagem:'Confira o e-mail e o telefone com DDI e DDD.'});
    }
    const base=baseDoLink();
    if(!base)return res.status(503).json({mensagem:'Configure NC_LINK_BASE_URL com o endereço do frontend.'});
    const token=randomBytes(32).toString('base64url');
    const url=base+'/tratativa-operacao#'+token;
    const {rows:[auditoria]}=await pool.query(
      "SELECT numero,contrato,origem FROM reg_auditoria WHERE auditoria=$1",[req.params.id]);
    if(!auditoria)return res.status(404).json({mensagem:'Auditoria não encontrada.'});
    const {rows:[link]}=await pool.query(
      "INSERT INTO reg_auditoria_link(id,auditoria,token_hash,criado_por) "+
      "SELECT $1,$2,$3,$4 WHERE EXISTS (SELECT 1 FROM reg_nc WHERE auditoria=$2 AND presente AND estado<>'Tratada') "+
      "ON CONFLICT(id) DO NOTHING RETURNING expira_em",
      [pedido,req.params.id,hash(token),req.user.id]);
    if(!link)return res.status(409).json({mensagem:'A auditoria está sem NC pendente ou este envio já foi solicitado.'});

    const assunto='Tratativa NC · Auditoria PF #'+auditoria.numero;
    const texto=[assunto,auditoria.contrato||'', 'Vigilante auditado: '+(auditoria.origem.colaborador||'não identificado'),
      '', 'Acesse o link para consultar as NCs e registrar a solução e a evidência de cada item.',
      url,'','O link é válido por 7 dias. Use-o apenas com a equipe responsável pela tratativa.'].join('\n');
    const [porEmail,porWhatsApp]=await Promise.all([
      email?(modoEmail==='outlook-web'?enviarEmailOutlook(email,assunto,texto):enviarEmail(email,assunto,texto)):null,
      whatsapp?(webPronto()?enviarWhatsAppWeb(whatsapp,texto).then(entrega=>entrega.estado):
        'WhatsApp desconectado. Conecte a sessão em Cobrança por carteira.'):null
    ]);
    const resultados={email:porEmail,whatsapp:porWhatsApp};
    await pool.query('UPDATE reg_auditoria_link SET entregas=$2 WHERE id=$1',[pedido,JSON.stringify(resultados)]);
    const emailUsuario=modoEmail==='outlook-web'?resultadoOutlook(resultados.email):resultados.email;
    res.json({url,expira_em:link.expira_em,resultados:{email:emailUsuario,whatsapp:resultados.whatsapp}});
  });
}

export const tratativasOperacao=Router();
tratativasOperacao.use(async(req,res,next)=>{
  const token=req.get('X-NC-Link')||'';
  if(!/^[\w-]{43}$/.test(token))return res.status(404).json({mensagem:'Link de tratativa inválido.'});
  const {rows:[link]}=await pool.query(
    "SELECT l.id,l.auditoria,l.criado_por,l.expira_em>now() AS valido,a.numero,a.contrato,a.origem->>'colaborador' AS vigilante "+
    'FROM reg_auditoria_link l JOIN reg_auditoria a USING(auditoria) WHERE l.token_hash=$1',[hash(token)]);
  if(!link)return res.status(404).json({mensagem:'Link de tratativa inválido.'});
  if(!link.valido)return res.status(410).json({mensagem:'Este link venceu. Solicite um novo link ao Regulatório.'});
  req.link=link;
  next();
});

tratativasOperacao.get('/',async(req,res)=>{
  const {auditoria,numero,contrato,vigilante}=req.link;
  const {rows:itens}=await pool.query("SELECT id,pergunta,estado,versao FROM reg_nc WHERE auditoria=$1 AND presente ORDER BY pergunta,id",[auditoria]);
  res.json({numero,contrato,vigilante,itens});
});

tratativasOperacao.post('/:id',(req,res,next)=>{
  if(!uuid.test(req.params.id))return res.sendStatus(404);
  upload(req,res,error=>error?res.status(400).json({mensagem:'Envie uma evidência JPG, PNG ou PDF de até 8 MB.'}):next());
},async(req,res)=>{
  const operador=typeof req.body?.operador==='string'?req.body.operador.trim():'';
  const nota=typeof req.body?.nota==='string'?req.body.nota.trim():'';
  const versao=Number(req.body?.versao);
  const evidencia=validarEvidencia(req.file);
  if(!operador||operador.length>150||!nota||nota.length>5000||!Number.isInteger(versao)||versao<1||versao>2147483647||!evidencia){
    return res.status(400).json({mensagem:'Informe seu nome, descreva a solução e anexe uma evidência JPG, PNG ou PDF de até 8 MB.'});
  }
  const {rows}=await pool.query(
    "WITH tratada AS (UPDATE reg_nc SET estado='Tratada',nota=$4,conclusao=now(),versao=versao+1 "+
      "WHERE id=$1 AND auditoria=$2 AND presente AND estado<>'Tratada' AND versao=$3 "+
      "AND EXISTS(SELECT 1 FROM reg_auditoria_link WHERE id=$11 AND expira_em>now()) RETURNING id), "+
    "anexo AS (INSERT INTO reg_nc_anexo(id,nc,autor,nome,mime,arquivo,operador) "+
      "SELECT $5,id,$6,$7,$8,$9,$10 FROM tratada) "+
    "INSERT INTO reg_nc_evento(nc,autor,tipo,detalhe) SELECT id,$6,'Tratativa da operação',"+
      "jsonb_build_object('estado','Tratada','nota',$4::text,'operador',$10::text,'link',$11::uuid) FROM tratada RETURNING nc",
    [req.params.id,req.link.auditoria,versao,nota,randomUUID(),req.link.criado_por,evidencia.nome,
      evidencia.mime,evidencia.arquivo,operador,req.link.id]);
  if(!rows.length)return res.status(409).json({mensagem:'Esta NC foi atualizada ou saiu da auditoria. Recarregue o link antes de continuar.'});
  res.sendStatus(204);
});
