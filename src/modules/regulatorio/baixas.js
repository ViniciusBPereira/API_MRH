// Rótulos abreviados do fluxo PF - Auditoria. A comparação é por igualdade
// após normalização: palavras compartilhadas não bastam para fechar uma NC.
const rotulos = new Map([
  ['logo graber','tem logo da graber'],
  ['validade cracha','o cracha esta dentro da validade de 2 anos'],
  ['cracha vigilante','tem cracha padrao vigilante'],
  ['cnv nao igual','n da cnv no cracha e igual ao da cnv'],
]);

function normalizar(texto){
  return String(texto ?? '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
}

export function tarefaRealizada(tarefa){
  const status=normalizar(tarefa.status);
  return String(tarefa.status??'').trim()==='85'||
    (['finalizada','realizada'].includes(status) && Number.isFinite(Date.parse(tarefa.termino)));
}

export function identificarBaixas(rows){
  const auditorias = new Map();
  for(const row of rows){
    if(!row.pergunta_id || !row.filhas?.length) continue;
    if(!auditorias.has(row.auditoria)) auditorias.set(row.auditoria,[]);
    auditorias.get(row.auditoria).push(row);
  }

  const baixas = [];
  let semVinculo = 0;
  for(const perguntas of auditorias.values()){
    const filhas = perguntas[0].filhas;
    const vinculadas = new Map();
    let abertaSemVinculo = false;
    for(const filha of filhas){
      const nome = normalizar(filha.nome).replace(/^nc(?: |$)/,'');
      const descricao = rotulos.get(nome) ?? nome;
      let candidatas = perguntas.filter(p => {
        const pergunta = normalizar(p.pergunta);
        return pergunta === nome || pergunta === descricao;
      });
      // Uma auditoria com uma única NC e uma única filha admite vínculo pelo pai.
      if(!candidatas.length && !rotulos.has(nome) && perguntas.length===1 && filhas.length===1)
        candidatas=perguntas;
      const finalizada = tarefaRealizada(filha);
      if(candidatas.length!==1){
        if(finalizada) semVinculo++;
        else abertaSemVinculo=true;
        continue;
      }
      const nc = candidatas[0];
      if(!vinculadas.has(nc)) vinculadas.set(nc,[]);
      vinculadas.get(nc).push({...filha,finalizada});
    }

    for(const [nc,tarefas] of vinculadas){
      if(abertaSemVinculo || !tarefas.every(t=>t.finalizada)) continue;
      const datas=tarefas.map(t=>t.termino).filter(t=>Number.isFinite(Date.parse(t)));
      const ultima=datas.sort((a,b)=>Date.parse(b)-Date.parse(a))[0]??null;
      baixas.push({auditoria:nc.auditoria, pergunta_id:nc.pergunta_id, termino:ultima,
        tarefas:tarefas.map(t=>t.numero)});
    }
  }
  return {baixas,semVinculo};
}

export async function aplicarBaixas(db,baixas,autor){
  if(!baixas.length) return 0;
  // Atualização e histórico pertencem à mesma transação da sincronização.
  // O histórico impede repetir uma baixa, inclusive depois de reabertura manual.
  const result = await db.query(`
    WITH fonte AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb)
        AS x(auditoria uuid,pergunta_id uuid,termino timestamptz,tarefas jsonb)
    ), atualizadas AS (
      UPDATE reg_nc n SET estado='Tratada',conclusao=f.termino,versao=n.versao+1
      FROM fonte f WHERE n.auditoria=f.auditoria AND n.pergunta_id=f.pergunta_id
        AND n.presente AND n.estado<>'Tratada'
        AND NOT EXISTS (SELECT 1 FROM reg_nc_evento e WHERE e.nc=n.id AND e.tipo='Baixa GPSVISTA')
      RETURNING n.id,f.tarefas,f.termino
    )
    INSERT INTO reg_nc_evento(nc,autor,tipo,detalhe)
    SELECT id,$2,'Baixa GPSVISTA',jsonb_build_object('estado','Tratada','tarefas',tarefas,
      'conclusao',termino,'nota','Tarefa(s) filha(s) finalizada(s) no GPSVISTA: ' ||
      (SELECT string_agg(numero,', ') FROM jsonb_array_elements_text(tarefas) AS t(numero)))
    FROM atualizadas RETURNING nc`,[JSON.stringify(baixas),autor]);
  return result.rows.length;
}
