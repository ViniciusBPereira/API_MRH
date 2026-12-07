import corp from '../../config/corpDb.js';
import {tarefaRealizada} from './baixas.js';

const AUDITORIA='cd453789-0ae2-41c0-a0bb-0f369386be78';
const LEGADO='893ec618-cf04-4840-a284-b8a61133dee4';

export async function buscarAuditorias(){
  const result=await corp.query(`
    WITH ultima AS (
      SELECT DISTINCT ON (r.tarefaid,r.perguntaid)
        r.tarefaid,r.perguntaid,r.perguntadescricao,r.conteudo
      FROM dw_vista.ft_checklist_resposta_full r
      WHERE r.checklistid=$1 AND r.tipo=1 AND r.perguntaid IS NOT NULL
      ORDER BY r.tarefaid,r.perguntaid,r.ultimaresposta DESC NULLS LAST,r.data DESC NULLS LAST,r.id DESC
    )
    , colaboradores AS (
      SELECT DISTINCT ON (r.tarefaid) r.tarefaid,btrim(r.conteudo) AS nome
      FROM dw_vista.ft_checklist_resposta_full r
      WHERE r.checklistid=$1
        AND regexp_replace(translate(lower(r.perguntadescricao),
          'áàâãäéèêëíìîïóòôõöúùûüç','aaaaaeeeeiiiiooooouuuuc'),'[^a-z0-9]','','g')
          ~ '^informe(o?a?)?responsavelpeloaten?dimento'
        AND r.conteudo ~ '[^[:space:]]' AND r.conteudo !~* '(https?://|data:image/)'
      ORDER BY r.tarefaid,r.ultimaresposta DESC NULLS LAST,r.data DESC NULLS LAST,r.id DESC
    )
    , finalizadas AS (
      SELECT ft.*,row_number() OVER(PARTITION BY ft.estruturaidcr ORDER BY ft.terminoreal DESC NULLS LAST,ft.numero DESC,ft.id DESC) AS posicao
      FROM dw_vista.ft_tarefa ft WHERE ft.checklistid=$1 AND ft.status='FINALIZADA'
    )
    , filhas AS (
      SELECT f.tarefapai::text AS pai,
        jsonb_agg(jsonb_build_object('numero',f.numero,'nome',f.nome,
          'status',f.status,'termino',f.terminoreal,'prazo',f.prazo,'executado_por',f.executadopor)
          ORDER BY f.terminoreal DESC NULLS LAST,f.numero DESC) AS tarefas
      FROM dw_vista.ft_tarefa f WHERE f.checklistid=$2 AND f.tarefapai IS NOT NULL
      GROUP BY f.tarefapai::text
    )
    SELECT filhas.tarefas AS filhas, ft.id AS auditoria,ft.numero,r.perguntaid AS pergunta_id,r.perguntadescricao AS pergunta,
      cr.descricao AS contrato,jsonb_build_object('cr_id',cr.id_cr,'mais_recente',ft.posicao=1,'resposta',r.conteudo,'auditoria',ft.nome,'execucao',ft.terminoreal,
      'colaborador',colaboradores.nome,'executado_por',ft.executadopor,'diretor',cr.diretorregional,'regional',cr.gerenteregional,
      'gerente',cr.gerente,'supervisor',cr.supervisor) AS origem
    FROM finalizadas ft LEFT JOIN ultima r ON ft.id=r.tarefaid AND lower(btrim(r.conteudo)) IN ('não','nao')
    LEFT JOIN colaboradores ON colaboradores.tarefaid=ft.id
    LEFT JOIN filhas ON filhas.pai=ft.numero::text
    JOIN dw_vista.dm_cr cr ON cr.id_cr=ft.estruturaidcr
    WHERE ft.checklistid=$1 AND ft.status='FINALIZADA'`,[AUDITORIA,LEGADO]);
  return result.rows;
}

function urlsFotos(texto){
  const fotos=[];
      for(const trecho of texto.match(/https?:\/\/[^\s<>"'\]\}]+/gi)||[]){
        try{
          const url=new URL(trecho);
          if(!url.username&&!url.password&&!fotos.includes(url.href))fotos.push(url.href);
        }catch{ /* Registro sem URL válida. */ }
      }
  return fotos;
}

export async function buscarLegado(numero){
  const {rows}=await corp.query(`SELECT ft.numero,ft.nome,ft.status,ft.prazo,ft.terminoreal,
    coalesce(ft.terminoreal::date,CURRENT_DATE)-ft.prazo::date AS dias,
    CASE WHEN ft.prazo IS NULL THEN 'Sem prazo'
      WHEN ft.prazo<CURRENT_DATE AND (upper(btrim(ft.status::text)) NOT IN ('FINALIZADA','REALIZADA') OR ft.terminoreal IS NULL) THEN 'Atrasada'
      WHEN ft.terminoreal<=ft.prazo THEN 'No prazo'
      WHEN ft.terminoreal>ft.prazo THEN 'Fora do prazo' ELSE 'Em aberto' END AS sla,
    coalesce((SELECT jsonb_agg(jsonb_build_object('pergunta',r.perguntadescricao,'resposta',r.conteudo,'tipo',r.tipo)
      ORDER BY r.perguntaordem,r.data) FROM dw_vista.ft_checklist_resposta_full r
      WHERE r.checklistid=$1 AND r.tarefaid=ft.id),'[]'::jsonb) AS checklist
    FROM dw_vista.ft_tarefa ft WHERE ft.checklistid=$1 AND ft.tarefapai::text=$2::text ORDER BY ft.numero`,[LEGADO,numero]);
  return rows.map(t=>({...t,realizada:tarefaRealizada({status:t.status,termino:t.terminoreal}),
    checklist:t.checklist.map(r=>r.tipo===2?{...r,fotos:urlsFotos(r.resposta||'')}:r)}));
}

export async function buscarChecklist(auditoria){
  const {rows}=await corp.query(`SELECT id,perguntaid,perguntadescricao,perguntaordem,tipo,conteudo
    FROM dw_vista.ft_checklist_resposta_full
    WHERE checklistid=$1 AND tarefaid=$2 AND (tipo=1 OR (tipo=2 AND conteudo ~* 'https?://'))
    ORDER BY perguntaordem NULLS LAST,perguntaid,tipo,ultimaresposta DESC NULLS LAST,data DESC NULLS LAST,id DESC`,
    [AUDITORIA,auditoria]);
  const grupos=new Map();
  for(const row of rows){
    const chave=row.perguntaid||row.id;
    if(!grupos.has(chave))grupos.set(chave,{id:chave,pergunta:row.perguntadescricao,resposta:null,fotos:[]});
    const grupo=grupos.get(chave);
    if(row.tipo===1&&grupo.resposta===null)grupo.resposta=row.conteudo??'';
    if(row.tipo===2){
      for(const url of urlsFotos(row.conteudo))if(!grupo.fotos.includes(url))grupo.fotos.push(url);
    }
  }
  return [...grupos.values()];
}
