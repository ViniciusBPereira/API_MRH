import pool from '../../config/db.js';
import {permit} from '../../platform/auth.js';

const niveis = ['diretor','regional','gerente','supervisor'];
const cobrar = permit('regulatorio','cobrar');
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function chave(origem,nivel){
  return JSON.stringify(niveis.slice(0,niveis.indexOf(nivel)+1).map(campo=>origem[campo]||''));
}

export function carteiras(router){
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
    const {nivel,carteira,ids}=req.body;
    if(!['gerente','supervisor'].includes(nivel)||!Array.isArray(carteira)||
      carteira.length!==niveis.indexOf(nivel)+1||!carteira.at(-1)||
      !Array.isArray(ids)||!ids.length||ids.length>300||!ids.every(id=>typeof id==='string'&&uuid.test(id))){
      return res.status(400).json({mensagem:'Selecione uma carteira e até 300 NCs para a cobrança.'});
    }
    const chaveCarteira=JSON.stringify(carteira);
    const db=await pool.connect();
    try{
      await db.query('BEGIN');
      const contato=await db.query('SELECT telefones FROM reg_carteira_contato WHERE carteira=$1',[chaveCarteira]);
      const telefones=contato.rows[0]?.telefones||[];
      const {rows}=await db.query(`SELECT id,numero,contrato,pergunta,origem FROM reg_nc
        WHERE id=ANY($1::uuid[]) AND presente AND estado<>'Tratada' ORDER BY id FOR UPDATE`,[ids]);
      if(!telefones.length||rows.length!==new Set(ids).size||rows.some(n=>chave(n.origem,nivel)!==chaveCarteira)){
        await db.query('ROLLBACK');
        return res.status(409).json({mensagem:'Confira os telefones e atualize a seleção. Todas as NCs precisam estar pendentes na carteira escolhida.'});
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
