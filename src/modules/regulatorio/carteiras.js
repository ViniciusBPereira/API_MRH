import {compartilhada} from './sessao-central.js';
import {salaWhatsApp} from './sala-outlook.js';
import pool from '../../config/db.js';
import {adminOnly,permit} from '../../platform/auth.js';
import {configuracaoWhatsApp,enviarWhatsApp} from './whatsapp.js';
import {enviarWhatsAppWeb,estadoWhatsAppWeb,gruposWhatsAppWeb,iniciarWhatsAppWeb,webAtivo,webPronto} from './whatsapp-web.js';

const niveis = ['diretor','regional','gerente','supervisor'];
const cobrar = permit('regulatorio','cobrar');
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function chave(origem,nivel){
  return JSON.stringify(niveis.slice(0,niveis.indexOf(nivel)+1).map(campo=>origem[campo]||''));
}

function estadoLote(resultado,criado){
  const lote=resultado??{processando:true};
  const atualizado=new Date(lote.atualizadoEm??criado).getTime();
  if(lote.processando&&Date.now()-atualizado>15*60*1000)return {...lote,processando:false,interrompido:true};
  return lote;
}

export function carteiras(router){
  const permiteSala=()=>compartilhada()&&webAtivo()&&Boolean(salaWhatsApp.urlSala());
  async function status(req,res){
    const admin=req.user.role==='admin';
    const dados=estadoWhatsAppWeb(admin);
    if(admin&&permiteSala()){
      dados.permiteSala=true;
      dados.sala=await salaWhatsApp.consultarSala(req.sessionId);
    }
    res.set('Cache-Control','no-store').json(dados);
  }
  router.get('/whatsapp-web',cobrar,status);
  router.post('/whatsapp-web/conectar',adminOnly,async(req,res)=>{
    if(compartilhada())await iniciarWhatsAppWeb();else iniciarWhatsAppWeb();
    return status(req,res);
  });
  router.post('/whatsapp-web/parear',adminOnly,async(req,res)=>{
    if(!permiteSala())return res.sendStatus(404);
    try{
      await iniciarWhatsAppWeb();
      await salaWhatsApp.iniciarSala(req.sessionId);
    }catch{return res.status(409).json({mensagem:'Confira a disponibilidade do perfil do WhatsApp.'});}
    return status(req,res);
  });
  router.post('/whatsapp-web/finalizar',adminOnly,async(req,res)=>{
    if(!permiteSala())return res.sendStatus(404);
    if(!await salaWhatsApp.encerrarSala(req.sessionId))return res.status(409).json({mensagem:'Sala ocupada. Confira a sessão do administrador.'});
    return status(req,res);
  });
  router.get('/whatsapp-web/grupos',adminOnly,async(_req,res)=>res.json(await gruposWhatsAppWeb()));

  router.get('/carteiras/inspetores',cobrar,async(_req,res)=>{
    const {rows}=await pool.query('SELECT carteira,telefones,inspetores,grupo_whatsapp FROM reg_carteira_contato');
    res.json({whatsapp:!webAtivo()&&Boolean(configuracaoWhatsApp()),
      grupos:Object.fromEntries(rows.filter(r=>r.grupo_whatsapp).map(r=>[r.carteira,r.grupo_whatsapp])),
      carteiras:Object.fromEntries(rows.map(r=>[
      r.carteira,r.inspetores??r.telefones.map(telefone=>({nome:'',telefone}))
    ]))});
  });

  router.put('/carteiras/grupo',adminOnly,async(req,res)=>{
    const {carteira,grupo}=req.body;
    if(!Array.isArray(carteira)||![3,4].includes(carteira.length)||!carteira.at(-1)||
      !carteira.every(nome=>typeof nome==='string'&&nome.length<=250)||
      (grupo!==null&&!(await gruposWhatsAppWeb()).some(chat=>chat.id===grupo))){
      return res.status(400).json({mensagem:'Selecione um grupo vinculado ao WhatsApp da operação.'});
    }
    await pool.query(`INSERT INTO reg_carteira_contato(carteira,telefones,grupo_whatsapp) VALUES($1,'{}',$2)
      ON CONFLICT(carteira) DO UPDATE SET grupo_whatsapp=excluded.grupo_whatsapp`,[JSON.stringify(carteira),grupo]);
    res.json({grupo});
  });

  router.put('/carteiras/inspetores',cobrar,permit('regulatorio','tratar'),async(req,res)=>{
    const {carteira,inspetores}=req.body;
    if(!Array.isArray(carteira)||![3,4].includes(carteira.length)||!carteira.at(-1)||
      !carteira.every(nome=>typeof nome==='string'&&nome.length<=250)||
      !Array.isArray(inspetores)||inspetores.length>20||
      !inspetores.every(c=>typeof c?.nome==='string'&&c.nome.trim().length<=120&&
        typeof c.telefone==='string'&&/^[1-9]\d{9,14}$/.test(c.telefone))){
      return res.status(400).json({mensagem:'Confira a carteira, os nomes e os telefones. Limite de 20 contatos por carteira.'});
    }
    const contatos=[...new Map(inspetores.map(({nome,telefone})=>[telefone,{nome:nome.trim(),telefone}])).values()];
    await pool.query(`INSERT INTO reg_carteira_contato(carteira,telefones,inspetores) VALUES($1,$2,$3)
      ON CONFLICT(carteira) DO UPDATE SET telefones=excluded.telefones,inspetores=excluded.inspetores`,[
      JSON.stringify(carteira),contatos.map(c=>c.telefone),JSON.stringify(contatos)]);
    res.json(contatos);
  });

  router.get('/carteiras/envios/:pedido',cobrar,async(req,res)=>{
    if(!uuid.test(req.params.pedido))return res.sendStatus(400);
    const {rows}=await pool.query('SELECT resultado,criado FROM reg_whatsapp_lote WHERE id=$1 AND autor=$2',[req.params.pedido,req.user.id]);
    if(!rows.length)return res.sendStatus(404);
    res.json(estadoLote(rows[0].resultado,rows[0].criado));
  });

  router.get('/carteiras/ultimo-envio',cobrar,async(req,res)=>{
    const {carteira}=req.query;
    if(typeof carteira!=='string'||carteira.length>1100)return res.sendStatus(400);
    const {rows:[lote]}=await pool.query(`SELECT id,resultado,criado FROM reg_whatsapp_lote
      WHERE carteira=$1 AND autor=$2 ORDER BY criado DESC LIMIT 1`,[carteira,req.user.id]);
    res.json(lote?{pedido:lote.id,criado:lote.criado,...estadoLote(lote.resultado,lote.criado)}:null);
  });

  router.get('/carteiras',cobrar,async(_req,res)=>{
    const {rows}=await pool.query('SELECT carteira,telefones FROM reg_carteira_contato');
    res.json(Object.fromEntries(rows.map(r=>[r.carteira,r.telefones])));
  });

  router.put('/carteiras',cobrar,permit('regulatorio','tratar'),async(req,res)=>{
    const {carteira,telefones}=req.body;
    if(!Array.isArray(carteira)||![3,4].includes(carteira.length)||!carteira.at(-1)||
      !carteira.every(x=>typeof x==='string'&&x.length<=250)||
      !Array.isArray(telefones)||telefones.length>20||
      !telefones.every(x=>typeof x==='string'&&/^[1-9]\d{9,14}$/.test(x))){
      return res.status(400).json({mensagem:'Confira a carteira e informe até 20 telefones com código do país e DDD.'});
    }
    const numeros=[...new Set(telefones)];
    await pool.query(`INSERT INTO reg_carteira_contato(carteira,telefones) VALUES($1,$2)
      ON CONFLICT(carteira) DO UPDATE SET telefones=excluded.telefones`,[JSON.stringify(carteira),numeros]);
    res.json(numeros);
  });

  router.post('/carteiras/cobrancas',cobrar,async(req,res)=>{
    const {nivel,carteira,ids,pedido,paraGrupo=false}=req.body;
    if(!['gerente','supervisor'].includes(nivel)||!Array.isArray(carteira)||
      carteira.length!==niveis.indexOf(nivel)+1||!carteira.at(-1)||
      !Array.isArray(ids)||!ids.length||ids.length>300||!ids.every(id=>typeof id==='string'&&uuid.test(id))){
      return res.status(400).json({mensagem:'Selecione uma carteira e até 300 NCs para a cobrança.'});
    }
    const chaveCarteira=JSON.stringify(carteira);
    const direto=pedido!==undefined;
    const viaWeb=direto&&webAtivo();
    const config=direto&&!viaWeb&&configuracaoWhatsApp();
    if(direto&&!uuid.test(pedido))return res.sendStatus(400);
    if(direto&&!(viaWeb?webPronto():config)){
      return res.status(503).json({mensagem:'Conecte o WhatsApp da operação antes de enviar.'});
    }
    if(paraGrupo&&!viaWeb)return res.sendStatus(400);
    const db=await pool.connect();
    try{
      await db.query('BEGIN');
      const contato=await db.query('SELECT telefones,inspetores,grupo_whatsapp FROM reg_carteira_contato WHERE carteira=$1',[chaveCarteira]);
      const telefones=contato.rows[0]?.telefones||[];
      const grupo=contato.rows[0]?.grupo_whatsapp;
      const {rows}=await db.query(`SELECT id,numero,contrato,pergunta,origem FROM reg_nc
        WHERE id=ANY($1::uuid[]) AND presente AND estado<>'Tratada' ORDER BY id FOR UPDATE`,[ids]);
      if(!(paraGrupo?grupo:telefones.length)||rows.length!==new Set(ids).size||rows.some(n=>chave(n.origem,nivel)!==chaveCarteira)){
        await db.query('ROLLBACK');
        return res.status(409).json({mensagem:'Confira os telefones e atualize a seleção. Todas as NCs precisam estar pendentes na carteira escolhida.'});
      }
      if(direto){
        await db.query('SELECT pg_advisory_xact_lock(701908,hashtext($1))',[chaveCarteira]);
        const outro=await db.query(`SELECT 1 FROM reg_whatsapp_lote
          WHERE carteira=$1 AND id<>$2 AND (
            (resultado IS NULL AND criado>=now()-interval '15 minutes')
            OR ((resultado->>'processando')::boolean AND (resultado->>'atualizadoEm')::timestamptz>=now()-interval '15 minutes')
          ) LIMIT 1`,[chaveCarteira,pedido]);
        if(outro.rows.length){
          await db.query('ROLLBACK');
          return res.status(409).json({mensagem:'Esta carteira já tem um envio em andamento.'});
        }
        const contatos=paraGrupo?[{telefone:grupo,nome:'Grupo da carteira'}]:
          (contato.rows[0].inspetores??telefones.map(telefone=>({telefone,nome:''})));
        const destinatarios=contatos.map(c=>({...c,estado:'Na fila'}));
        const progresso={processando:true,destinatarios,atualizadoEm:new Date().toISOString()};
        const inserido=await db.query(`INSERT INTO reg_whatsapp_lote(id,autor,carteira,resultado)
          VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,[pedido,req.user.id,chaveCarteira,JSON.stringify(progresso)]);
        if(!inserido.rows.length){
          const existente=await db.query('SELECT resultado,criado FROM reg_whatsapp_lote WHERE id=$1 AND autor=$2 AND carteira=$3',[pedido,req.user.id,chaveCarteira]);
          await db.query('COMMIT');
          if(!existente.rows.length)return res.sendStatus(409);
          return res.json(estadoLote(existente.rows[0].resultado,existente.rows[0].criado));
        }
        await db.query('COMMIT');
        const auditorias=[...new Set(rows.map(n=>n.numero))].sort((a,b)=>a-b);
        const referencias=auditorias.slice(0,8).map(numero=>'#'+numero).join(', ')+(auditorias.length>8?' e outras':'');
        for(const destinatario of destinatarios){
          const {telefone}=destinatario;
          destinatario.estado='Em envio';
          progresso.atualizadoEm=new Date().toISOString();
          await db.query('UPDATE reg_whatsapp_lote SET resultado=$2 WHERE id=$1',[pedido,JSON.stringify(progresso)]);
          const mensagem=`Olá! A carteira de ${carteira.at(-1)} tem ${rows.length} NC(s) pendente(s). Auditorias: ${referencias}. Consulte a Tratativa NC no painel e informe a providência e a previsão de conclusão.`;
          const entrega=viaWeb?await enviarWhatsAppWeb(telefone,mensagem):
            await enviarWhatsApp(config,telefone,[carteira.at(-1).replace(/\s+/g,' '),String(rows.length),referencias]);
          Object.assign(destinatario,entrega);
          progresso.atualizadoEm=new Date().toISOString();
          await db.query('UPDATE reg_whatsapp_lote SET resultado=$2 WHERE id=$1',[pedido,JSON.stringify(progresso)]);
        }
        const resultado={destinatarios};
        const aceitos=destinatarios.filter(d=>d.mensagemId).length;
        await db.query('BEGIN');
        await db.query('UPDATE reg_whatsapp_lote SET resultado=$2 WHERE id=$1',[pedido,JSON.stringify(resultado)]);
        await db.query(`INSERT INTO reg_nc_evento(nc,autor,tipo,detalhe)
          SELECT id,$2,'Cobrança WhatsApp',$3 FROM unnest($1::uuid[]) AS n(id)`,[
          rows.map(n=>n.id),req.user.id,JSON.stringify({lote:pedido,resultado:`${aceitos} de ${contatos.length} mensagens aceitas pelo WhatsApp`})]);
        await db.query('COMMIT');
        return res.json(resultado);
      }
      const links=[];
      for(let offset=0;offset<rows.length;offset+=5){
        const lote=rows.slice(offset,offset+5);
        const parte=Math.floor(offset/5)+1;
        const mensagem=['Olá! Seguem as tratativas NC pendentes para acompanhamento.',
          ...lote.map(n=>`PF #${n.numero} · ${String(n.contrato||'').slice(0,100)} · ${n.pergunta.slice(0,125)}`),
          'Por favor, informe a providência e a previsão de conclusão.'].join('\n');
        for(const telefone of telefones){
          links.push({telefone,parte,url:`https://wa.me/${telefone}?text=${encodeURIComponent(mensagem)}`});
        }
      }
      await db.query(`INSERT INTO reg_nc_evento(nc,autor,tipo,detalhe)
        SELECT id,$2,'Cobrança WhatsApp',$3 FROM unnest($1::uuid[]) AS n(id)`,[
        [...new Set(ids)],req.user.id,JSON.stringify({destino:telefones.join(', '),resultado:'Lote preparado no painel'})]);
      await db.query('COMMIT');
      res.json({links});
    }catch(error){await db.query('ROLLBACK');throw error;}
    finally{db.release();}
  });
}
