import {questoes,tempoExato,permanencia} from './entrevista.js';
import {dia,erro} from './portal.js';

const hoje="(now() AT TIME ZONE 'America/Sao_Paulo')::date";
export async function consultarPainel(pool,filtros,analise,exportar=false,ids){
  const {de,ate,cr,diretor,gerente,busca,tempo,contato,funcao}=filtros;
  const cond=['NOT bloqueada'],valores=[];
  function filtrar(sql,v){valores.push(v);cond.push(sql.replace('?', '$'+valores.length));}
  for(const valor of Object.values(filtros))if(typeof valor!=='string'||valor.length>220)erro('Filtro inválido.');
  if((de&&!dia(de))||(ate&&!dia(ate))||(de&&ate&&de>ate))erro('Confira o intervalo de datas.');
  if(de)filtrar('ultimo_dia>=?',de);
  if(ate)filtrar('ultimo_dia<=?',ate);
  for(const [k,v] of Object.entries({cr,diretor,gerente,funcao}))if(v)filtrar("dados->>'"+k+"'=?",v);
  if(busca)filtrar("strpos(lower(concat_ws(' ',e.mrh,dados->>'nome',dados->>'matricula',dados->>'cr',dados->>'posto')),lower(?::text))>0",busca.trim());
  if(contato)filtrar("coalesce(c.situacao,'Sem registro')=?",contato);
  if(exportar)cond.push('respondido IS NOT NULL');
  if(ids){
    if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'||!/^\d{1,20}$/.test(id)))erro('Seleção inválida.');
    filtrar('e.mrh=ANY(?::text[])',ids);
  }
  const {rows}=await pool.query(`SELECT e.mrh,dados,telefone IS NOT NULL AS tem_telefone,ultimo_dia::text AS dia,respondido,
    CASE WHEN respondido IS NOT NULL THEN 'Respondida' WHEN ultimo_dia>${hoje} THEN 'Futura' ELSE 'Pendente' END AS status,
    CASE WHEN convite IS NOT NULL AND validade>now() THEN validade END AS validade,
    c.situacao AS contato,c.dia::text AS data_contato
    ${analise?(exportar?',respostas':",respostas - 'comentario' AS respostas"):''}
    FROM rh_entrevistas e LEFT JOIN LATERAL (
      SELECT situacao,dia FROM rh_contatos WHERE mrh=e.mrh ORDER BY dia DESC,id DESC LIMIT 1
    ) c ON true WHERE ${cond.join(' AND ')} ORDER BY ultimo_dia DESC,e.mrh DESC`,valores);
  for(const r of rows){
    if(analise||tempo)r.dados.tempo=permanencia(r.dados.admissao,r.dia);
    if(exportar)r.tempoCasa=tempoExato(r.dados.admissao,r.dia);
    if(r.respostas)r.respostas.tempo=r.dados.tempo;
  }
  return tempo?rows.filter(r=>r.dados.tempo===tempo):rows;
}

export function indicadores(feitas){
  return questoes.filter(([k,,op])=>op&&k!=='tipo').map(([k,titulo])=>{
    const mapa=new Map();
    let base=0;
    for(const r of feitas){
      const itens=[...new Set([r.respostas[k]].flat().filter(Boolean))];
      if(itens.length)base++;
      for(const v of itens)mapa.set(v,(mapa.get(v)||0)+1);
    }
    return {k,titulo,base,itens:[...mapa].sort((a,b)=>b[1]-a[1])};
  });
}

function agrupar(rows,valor){
  const grupos=new Map();
  for(const r of rows){
    if(r.status==='Futura')continue;
    const chave=valor(r)||'Não informado';
    const g=grupos.get(chave)||{chave,total:0,feitas:0,indicaria:0,baseIndicacao:0};
    g.total++;
    if(r.respondido)g.feitas++;
    if(r.respostas?.indicacao)g.baseIndicacao++;
    if(r.respostas?.indicacao==='Sim')g.indicaria++;
    grupos.set(chave,g);
  }
  return [...grupos.values()].sort((a,b)=>b.total-a.total);
}
export function macro(rows){
  return {
    mensal:agrupar(rows,r=>r.dia.slice(0,7)).sort((a,b)=>a.chave.localeCompare(b.chave)),
    contratos:agrupar(rows,r=>r.dados.cr),gerencias:agrupar(rows,r=>r.dados.gerente),
    funcoes:agrupar(rows,r=>r.dados.funcao),tempo:agrupar(rows,r=>r.dados.tempo),
    contatos:agrupar(rows,r=>r.contato||'Sem registro')
  };
}

export function relatorio(rows){
  return {questoes:questoes.filter(([k])=>k!=='tempo'&&(k!=='tipo'||rows.some(r=>r.respostas.tipo))).map(([id,titulo])=>({id,titulo})),
    linhas:rows,indicadores:indicadores(rows),macro:macro(rows)};
}
