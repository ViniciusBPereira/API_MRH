const phases=new Set(['queued','checking','downloading','extracting','environment','dependencies','starting','running','waiting_input','paused','finished']);
const text=(value,max=300)=>typeof value==='string'?value.slice(0,max):'';
const number=(value,max=1e12)=>typeof value==='number'&&Number.isFinite(value)&&value>=0?Math.min(value,max):null;
export function safeTelemetry(value){
 if(!value||typeof value!=='object')return {};
 return {phase:phases.has(value.phase)?value.phase:'running',message:text(value.message),
  elapsed_seconds:number(value.elapsed_seconds),memory_mb:number(value.memory_mb),
  downloaded_bytes:number(value.downloaded_bytes),package_bytes:number(value.package_bytes),
  warning_count:number(value.warning_count,100000)||0,error_count:number(value.error_count,100000)||0,
  progress:value.progress&&typeof value.progress==='object'?{current:number(value.progress.current),total:number(value.progress.total)}:null,
  last_output_at:typeof value.last_output_at==='string'&&Number.isFinite(Date.parse(value.last_output_at))?value.last_output_at:null,
  diagnosis:text(value.diagnosis,600),counters:Object.fromEntries(Object.entries(value.counters||{}).filter(([k,v])=>['pending','new_items','drafts','messages'].includes(k)&&number(v)!==null).slice(0,4))};
}
export function safeHealth(value){
 if(!value||typeof value!=='object'||typeof value.ready!=='boolean')return {};
 return {ready:value.ready,checked_at:new Date().toISOString(),checks:(Array.isArray(value.checks)?value.checks:[]).filter(c=>c&&typeof c==='object').slice(0,12).map(c=>({name:text(c.name,60),ok:c.ok===true,required:c.required===true,message:text(c.message,350)}))};
}
export function executionState(row){
 const online=Boolean(row.agent_enabled!==false&&row.connected!==false&&row.last_seen&&Date.now()-new Date(row.last_seen).getTime()<45000);
 const t=row.telemetry||{};
 if(row.status==='failed')return {code:'failed',label:'Falhou',message:row.error||row.last_error||'A execução terminou com erro.'};
 if(row.status==='cancelled')return {code:'cancelled',label:'Interrompida',message:'A execução foi encerrada. Ações já realizadas pelo robô não são desfeitas.'};
 if(row.status==='succeeded')return (t.warning_count||t.error_count)?{code:'attention',label:'Concluída com avisos',message:'O processo terminou com código zero, mas registrou avisos ou erros. Confira as pendências nos logs.'}:{code:'succeeded',label:'Concluída',message:'O processo terminou com código zero. A confirmação das ações externas depende do próprio robô.'};
 if(!row.run_id)return {code:'idle',label:row.enabled?'Pronta':'Desativada',message:'Nenhuma execução iniciada.'};
 if(!online)return {code:'offline',label:row.status==='queued'?'Aguardando executor':'Sem confirmação recente',message:row.last_seen?'O executor perdeu contato. O estado atual do processo ainda não foi confirmado.':'O executor foi cadastrado, mas ainda não se conectou. Inicie o executor para executar os robôs.'};
 if(row.status==='queued'){
  if(row.health?.ready===false)return {code:'blocked',label:'Ambiente indisponível',message:row.health.checks?.find(c=>c.required&&!c.ok)?.message||'Corrija os requisitos do executor.'};
  return {code:'queued',label:row.desired_state==='paused'?'Fila pausada':'Na fila',message:row.desired_state==='paused'?'Clique em Retomar para liberar esta execução.':'Aguardando uma vaga no executor.'};
 }
 if(row.status==='paused')return {code:'paused',label:'Pausada',message:'O executor confirmou a pausa.'};
 if(t.phase==='waiting_input')return {code:'waiting_input',label:'Aguardando ação',message:t.message||'O robô precisa de login ou outra ação na janela.'};
 if(['checking','downloading','extracting','environment','dependencies','starting'].includes(t.phase)||row.status==='starting')return {code:'starting',label:'Preparando',message:t.message||'Preparando arquivos e dependências.'};
 return {code:'running',label:'Executando',message:t.message||'O executor confirmou que o processo está ativo.'};
}
