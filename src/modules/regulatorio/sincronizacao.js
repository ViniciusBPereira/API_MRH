import pool from '../../config/db.js';
import {identificarBaixas,aplicarBaixas,tarefaRealizada} from './baixas.js';
import {buscarAuditorias} from './gps.js';
import {perguntaPodeGerarNC} from './perguntas.js';

export async function sincronizarNC({autor,desde}={}){
 const db=await pool.connect();
 try{
  await db.query('BEGIN');
  const lock=await db.query('SELECT pg_try_advisory_xact_lock(701907) AS ok');
  if(!lock.rows[0].ok){await db.query('ROLLBACK');return null;}
  let rows=await buscarAuditorias(desde);
  const auditorias=new Map();
  for(const {auditoria,numero,contrato,origem,filhas} of rows){
    if(auditorias.has(auditoria))continue;
    auditorias.set(auditoria,{auditoria,numero,contrato,origem:{
      ...origem,fora_origem:false,tarefas_nc:(filhas??[]).map(filha=>({...filha,realizada:tarefaRealizada(filha)}))
    }});
  }
  await db.query(`INSERT INTO reg_auditoria SELECT * FROM jsonb_to_recordset($1::jsonb)
    AS a(auditoria uuid,numero integer,contrato text,origem jsonb)
    ON CONFLICT(auditoria) DO UPDATE SET numero=excluded.numero,contrato=excluded.contrato,
      origem=jsonb_set(excluded.origem,'{tarefas_nc}',coalesce((
        SELECT jsonb_agg(CASE WHEN atual.tarefa IS NULL THEN anterior.tarefa||'{"arquivada":true}'::jsonb
          WHEN atual.tarefa->'checklist'='[]'::jsonb AND anterior.tarefa ? 'checklist'
            THEN jsonb_set(atual.tarefa,'{checklist}',anterior.tarefa->'checklist')
          ELSE atual.tarefa END)
        FROM jsonb_array_elements(excluded.origem->'tarefas_nc') AS atual(tarefa)
        FULL JOIN jsonb_array_elements(reg_auditoria.origem->'tarefas_nc') AS anterior(tarefa)
          ON atual.tarefa->>'numero'=anterior.tarefa->>'numero'
      ),'[]'::jsonb))`,
    [JSON.stringify([...auditorias.values()])]);
  if(desde&&auditorias.size){
    const crs=[...new Set([...auditorias.values()].map(a=>a.origem.cr_id).filter(Boolean))];
    await db.query(`WITH posicoes AS (
      SELECT auditoria,row_number() OVER(PARTITION BY origem->>'cr_id'
        ORDER BY origem->>'execucao' DESC NULLS LAST,numero DESC,auditoria DESC) AS posicao
      FROM reg_auditoria WHERE origem->>'cr_id'=ANY($1::text[])
        AND origem->>'fora_origem' IS DISTINCT FROM 'true'
    )
    UPDATE reg_auditoria a SET origem=jsonb_set(a.origem,'{mais_recente}',to_jsonb(p.posicao=1))
    FROM posicoes p WHERE a.auditoria=p.auditoria AND (a.origem->>'mais_recente')::boolean IS DISTINCT FROM (p.posicao=1)`,[crs]);
  }
  if(!desde)await db.query(`UPDATE reg_auditoria
    SET origem=origem||'{"fora_origem":true,"mais_recente":false}'::jsonb
    WHERE NOT (auditoria=ANY($1::uuid[])) AND origem->>'fora_origem' IS DISTINCT FROM 'true'`,[[...auditorias.keys()]]);
  rows=rows.filter(r=>r.pergunta_id&&perguntaPodeGerarNC(r.pergunta));
  // Uma filha aberta que sumiu do DW não pode gerar uma baixa por exclusão.
  const {rows:arquivadas}=await db.query(`SELECT a.auditoria,jsonb_agg(tarefa-'checklist') AS filhas
    FROM reg_auditoria a CROSS JOIN LATERAL jsonb_array_elements(a.origem->'tarefas_nc') AS t(tarefa)
    WHERE a.auditoria=ANY($1::uuid[]) AND tarefa->>'arquivada'='true'
    GROUP BY a.auditoria`,[[...auditorias.keys()]]);
  const porAuditoria=new Map(arquivadas.map(a=>[a.auditoria,a.filhas]));
  const {baixas,semVinculo}=identificarBaixas(rows.map(row=>({...row,
    filhas:[...(row.filhas??[]),...(porAuditoria.get(row.auditoria)??[])]
  })));
  const realizadas=new Map(baixas.map(item=>[`${item.auditoria}/${item.pergunta_id}`,{
    termino:item.termino,tarefas:item.tarefas
  }]));
  if(desde){
    await db.query('UPDATE reg_nc SET presente=false WHERE presente AND auditoria=ANY($1::uuid[])',[[...auditorias.keys()]]);
  }else await db.query('UPDATE reg_nc SET presente=false WHERE presente');
  await db.query(`INSERT INTO reg_nc(auditoria,pergunta_id,numero,pergunta,contrato,origem)
    SELECT auditoria,pergunta_id,numero,pergunta,contrato,origem FROM jsonb_to_recordset($1::jsonb)
    AS x(auditoria uuid,pergunta_id uuid,numero integer,pergunta text,contrato text,origem jsonb)
    ON CONFLICT(auditoria,pergunta_id) DO UPDATE SET pergunta=excluded.pergunta,contrato=excluded.contrato,
    numero=excluded.numero,origem=CASE WHEN excluded.origem->'realizada_gps'='null'::jsonb AND reg_nc.origem->>'realizada_gps' IS NOT NULL
      THEN jsonb_set(excluded.origem,'{realizada_gps}',reg_nc.origem->'realizada_gps') ELSE excluded.origem END,
    presente=true`,[JSON.stringify(rows.map(({filhas,...nc})=>({
      ...nc,origem:{...nc.origem,realizada_gps:realizadas.get(`${nc.auditoria}/${nc.pergunta_id}`)??null}
    })))]);
  const tratadas=await aplicarBaixas(db,baixas,autor);
  await db.query(`INSERT INTO reg_nc_sync(id,ultima,ultima_automatica,ultima_completa)
    VALUES(1,transaction_timestamp(),CASE WHEN $1 THEN transaction_timestamp() END,
      CASE WHEN NOT $1 THEN transaction_timestamp() END)
    ON CONFLICT(id) DO UPDATE SET ultima=excluded.ultima,
      ultima_automatica=coalesce(excluded.ultima_automatica,reg_nc_sync.ultima_automatica),
      ultima_completa=coalesce(excluded.ultima_completa,reg_nc_sync.ultima_completa)`,[Boolean(desde)]);
  const copiadas=[...auditorias.values()].reduce((total,a)=>total+a.origem.tarefas_nc.length,0);
  await db.query('COMMIT');return {total:rows.length,tratadas,semVinculo,realizadas:realizadas.size,copiadas};
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
