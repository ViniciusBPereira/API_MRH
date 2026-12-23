import {randomUUID} from 'node:crypto';
import {dia,erro} from './portal.js';
import {consultarTelefone} from './servidor.js';

export function numero(valor){
  if(typeof valor!=='string'||!/^[+() .0-9-]{10,28}$/.test(valor))return null;
  let n=valor.replace(/\D/g,'');
  if(n.length>=12&&n.startsWith('55'))n=n.slice(2);
  return /^[1-9]{2}(?:9\d{8}|[2-5]\d{7})$/.test(n)?'55'+n:null;
}
const versao='G360-D2';
export function rotasContato(rh,pool,operar){
  console.info('[RH-G360]',versao,'rotas carregadas');
  const hoje="(now() AT TIME ZONE 'America/Sao_Paulo')::date";
  async function obter(id){
    const {rows:[r]}=await pool.query('SELECT mrh,dados,telefone,ultimo_dia::text AS dia FROM rh_entrevistas WHERE mrh=$1 AND NOT bloqueada',[id]);
    if(!r)erro('MRH indisponível.',404);
    return r;
  }
  rh.get('/:mrh/contato',operar,async(req,res)=>{
    const {mrh,telefone}=await obter(req.params.mrh);
    const {rows}=await pool.query(`SELECT c.dia::text dia,c.situacao,u.nome,c.registrado FROM rh_contatos c
      JOIN platform_users u ON u.id=c.usuario WHERE c.mrh=$1 ORDER BY c.dia DESC,c.id DESC`,[mrh]);
    res.json({telefone,historico:rows});
  });
  rh.post('/:mrh/g360',operar,async(req,res)=>{
    const id=randomUUID().slice(0,8);
    const inicio=Date.now();
    const log=etapa=>console.info('[RH-G360]',versao,'id='+id,'ms='+(Date.now()-inicio),etapa);
    log('inicio');
    try{
      const r=await obter(req.params.mrh);
      const telefones=[...new Set((await consultarTelefone(r,log)).map(numero).filter(Boolean))];
      if(!telefones.length)erro('O G360 não apresentou um telefone brasileiro válido. Confira o cadastro no Portal.',422);
      log('concluido');
      res.json({telefones});
    }catch(e){
      log('falha status='+(e.statusRh||500));
      if(e.statusRh)erro(e.message+' ['+versao+' '+id+']',e.statusRh);
      throw e;
    }
  });
  rh.put('/:mrh/telefone',operar,async(req,res)=>{
    const telefone=req.body?.telefone===''?null:numero(req.body?.telefone);
    if(!telefone&&req.body?.telefone!=='')erro('Confira o telefone com DDD.');
    const r=await pool.query(`UPDATE rh_entrevistas SET telefone=$2,telefone_autor=$3,telefone_em=now()
      WHERE mrh=$1 AND NOT bloqueada AND telefone IS NOT DISTINCT FROM $4::text`,[req.params.mrh,telefone,req.user.id,req.body?.anterior||null]);
    if(!r.rowCount)erro('O telefone mudou. Reabra o contato antes de salvar.',409);
    res.json({telefone});
  });
  rh.post('/:mrh/contato',operar,async(req,res)=>{
    const {situacao,data,telefone}=req.body||{};
    const wpp=situacao==='Tentativa de WhatsApp';
    if(!wpp&&(!['Contato realizado','Sem sucesso'].includes(situacao)||!dia(data)))erro('Informe a data e o resultado.');
    const {rows:[r]}=await pool.query(`INSERT INTO rh_contatos(mrh,usuario,dia,situacao)
      SELECT mrh,$2,coalesce($3::date,${hoje}),$4 FROM rh_entrevistas
      WHERE mrh=$1 AND NOT bloqueada AND ($3::date IS NULL OR $3::date<=${hoje})
        AND ($4<>'Tentativa de WhatsApp' OR telefone=$5)
      RETURNING dia::text,situacao`,[req.params.mrh,req.user.id,wpp?null:dia(data),situacao,wpp?numero(telefone):null]);
    if(!r)erro('Confira a data, a MRH e o telefone salvo. Não use uma data futura.');
    res.json({...r,nome:req.user.nome});
  });
}
