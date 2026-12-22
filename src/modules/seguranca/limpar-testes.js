// Operação manual restrita aos dois testes identificados no painel.
export async function limparTestes(pool,confirmar=false){
  const db=await pool.connect();
  try{
    await db.query('BEGIN');
    const {rows}=await db.query(`SELECT id, protocolo::int AS protocolo, lider_id,
      dados->>'cr' AS cr, dados->>'colaborador' AS colaborador,
      to_char(ocorrido AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD HH24:MI') AS horario
      FROM ssma_acidentes WHERE protocolo IN (2,3) ORDER BY protocolo FOR UPDATE`);
    if(!rows.length){
      await db.query('ROLLBACK');
      return 'Nenhum dos dois protocolos foi encontrado. Nada alterado.';
    }
    const [a,b]=rows;
    if(rows.length!==2||a.cr!=='10555'||b.cr!=='10555'||a.horario!=='2026-12-22 10:00'||
       b.horario!=='2001-01-01 01:00'||b.colaborador?.trim().toUpperCase()!=='TESTE')
      throw Error('Protocolos, CR ou horários diferentes do painel. Limpeza cancelada.');
    const ids=rows.map(r=>r.id);
    const alertas=await db.query('SELECT estado FROM ssma_alertas WHERE acidente=ANY($1::uuid[]) FOR UPDATE',[ids]);
    if(alertas.rows.some(r=>r.estado==='Em envio'))throw Error('Existe envio em andamento. Aguarde e confira os canais.');
    const resumo=rows.map(r=>'#'+r.protocolo+' | CR '+r.cr+' | '+r.horario+' | '+r.colaborador).join('\n');
    if(!confirmar){
      await db.query('ROLLBACK');
      return resumo+'\nSimulação. Nenhum dado alterado.';
    }
    await db.query('DELETE FROM ssma_alertas WHERE acidente=ANY($1::uuid[])',[ids]);
    await db.query('DELETE FROM ssma_anexos WHERE acidente=ANY($1::uuid[])',[ids]);
    const removidos=await db.query('DELETE FROM ssma_acidentes WHERE id=ANY($1::uuid[]) RETURNING id',[ids]);
    if(removidos.rows.length!==2)throw Error('Quantidade inesperada. Limpeza cancelada.');
    await db.query(`DELETE FROM ssma_lideres l WHERE id=ANY($1::uuid[])
      AND NOT EXISTS (SELECT 1 FROM ssma_acidentes a WHERE a.lider_id=l.id)`,[rows.map(r=>r.lider_id).filter(Boolean)]);
    await db.query('COMMIT');
    return 'Protocolos #2 e #3 removidos. Numeração e configurações preservadas.';
  }catch(e){await db.query('ROLLBACK');throw e;}
  finally{db.release();}
}
