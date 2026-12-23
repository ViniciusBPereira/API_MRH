import {permanencia} from './entrevista.js';

export function erro(mensagem,status=400){throw Object.assign(Error(mensagem),{statusRh:status});}
const texto=v=>String(v??'').trim().replace(/\s+/g,' ').slice(0,200);
export function dia(v){
  const iso=texto(v).replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3');
  if(!/^\d{4}-\d\d-\d\d$/.test(iso)||iso<'1900-01-02'||!Number.isFinite(Date.parse(iso))||
    new Date(iso).toISOString().slice(0,10)!==iso)return '';
  return iso;
}
export function normalizar(lista){
  if(!Array.isArray(lista)||lista.length>30000)erro('Formato inválido ou mais de 30.000 registros. Reduza o período.');
  const vistos=new Map();
  for(const [i,r] of lista.entries()){
    const mrh=texto(r?.DS_ID),nome=texto(r?.RA_NOME),matricula=texto(r?.RA_MAT)||texto(r?.DS_MAT);
    const cr=texto(r?.DS_CR)||texto(r?.CTT_RES);
    const ultimo=dia(r?.DS_ULTIMO_DIA_TRABALHO_EFETIVO)||dia(r?.DS_ULT_DIA_TRAB)||dia(r?.TR_ULTIMO_DIA_TRAB);
    const codigo=texto(r?.DS_ID_PROCESSO_RESCISAO),filial=texto(r?.RA_FILIAL)||texto(r?.DS_FILIAL);
    if(!/^\d{1,20}$/.test(mrh)||!nome||!matricula||!cr||!ultimo||!/^\d{1,3}$/.test(codigo))
      erro('Confira os campos da rescisão na linha '+(i+1)+'. Nenhuma linha foi importada.');
    if(vistos.has(mrh))erro('A mesma MRH aparece mais de uma vez. Confira a paginação.');
    const admissao=dia(r.RA_ADMISSA);
    const tipo=texto(r.TR_DESCRICAO);
    const bloqueada=codigo==='13'||/falecimento|óbito|cancelad/i.test(tipo)||texto(r.D_E_L_E_T_)==='*';
    const dados={nome,matricula,filial,cr,admissao,funcao:texto(r.RJ_DESC),
      posto:texto(r.CTT_DESC01)||texto(r.CR),diretor:texto(r.CTT_XNDIRE),gerente:texto(r.CTT_XNGERE),
      tipo:tipo?codigo+' - '+tipo:'',codigo,tempo:permanencia(admissao,ultimo)};
    vistos.set(mrh,{mrh,dados,ultimo,bloqueada});
  }
  return [...vistos.values()];
}

export async function importar(pool,lista,usuario,origem,diaAgenda=null){
  const base=normalizar(lista);
  const db=await pool.connect();
  try{
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(701922)');
    // Nunca reatribuir uma resposta ou convite a outro vínculo.
    const conflito=await db.query(`SELECT 1 FROM rh_entrevistas e JOIN jsonb_to_recordset($1::jsonb)
      AS i(mrh text,dados jsonb) USING(mrh)
      WHERE e.dados->>'matricula'<>i.dados->>'matricula' OR e.dados->>'filial'<>i.dados->>'filial' LIMIT 1`,[JSON.stringify(base)]);
    if(conflito.rowCount)erro('Uma MRH mudou de matrícula ou filial. Confira a origem antes de importar.');
    await db.query(`INSERT INTO rh_entrevistas(mrh,dados,ultimo_dia,bloqueada)
      SELECT mrh,dados,ultimo,bloqueada FROM jsonb_to_recordset($1::jsonb) AS i(mrh text,dados jsonb,ultimo date,bloqueada boolean)
      ON CONFLICT(mrh) DO UPDATE SET dados=CASE WHEN rh_entrevistas.respondido IS NULL THEN excluded.dados ELSE rh_entrevistas.dados END,
        ultimo_dia=excluded.ultimo_dia,bloqueada=excluded.bloqueada,atualizado=now(),
        acesso_geral=CASE WHEN excluded.bloqueada OR excluded.dados IS DISTINCT FROM rh_entrevistas.dados
          OR excluded.ultimo_dia<>rh_entrevistas.ultimo_dia THEN NULL ELSE rh_entrevistas.acesso_geral END,
        convite=CASE WHEN excluded.bloqueada OR excluded.ultimo_dia>(now() AT TIME ZONE 'America/Sao_Paulo')::date
          THEN NULL ELSE rh_entrevistas.convite END`,[JSON.stringify(base)]);
    const bloqueadas=base.filter(r=>r.bloqueada).length;
    const {rows:[resumo]}=await db.query(`INSERT INTO rh_importacoes(usuario,origem,recebidas,gravadas,bloqueadas)
      VALUES($1,$2,$3,$4,$5) RETURNING origem,criado,recebidas,gravadas,bloqueadas`,[usuario,origem,base.length,base.length-bloqueadas,bloqueadas]);
    if(diaAgenda){
      const fim=await db.query("UPDATE rh_agenda SET estado='concluida',fim=now() WHERE dia=$1 AND estado='executando'",[diaAgenda]);
      if(!fim.rowCount)erro('Reserva da agenda de RH indisponível.',409);
    }
    await db.query('COMMIT');
    return resumo;
  }catch(e){await db.query('ROLLBACK');throw e;}
  finally{db.release();}
}
