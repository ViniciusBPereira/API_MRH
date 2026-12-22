export const saudes=['Em atendimento','Liberado','Com restrição','Afastado','Retorno','Sem atendimento médico','A confirmar'];
export const tipos=['Mal súbito','Trajeto','Acidente típico','Caso omisso'];
export const etapas=['Recebido','Em análise','Aguardando complemento','Em investigação','Acompanhamento','Encerrado'];
export const medidas=['Depoimento','Investigação','CAT','Mapa do trajeto','Boletim de ocorrência','Parecer do atendimento','Atividade compatível','Registro no SharePoint'];
export const validacao=mensagem=>{throw Object.assign(Error(mensagem),{validacao:true});};
export function limpar(valor,max=160,obrigatorio=true){
  if(valor==null&&!obrigatorio)return '';
  if(typeof valor!=='string'||valor.length>max||valor.includes('\0')||(obrigatorio&&!valor.trim()))validacao('Confira os campos obrigatórios e os limites de texto.');
  return valor.trim();
}
function opcao(valor,opcoes){
  if(!opcoes.includes(valor))validacao('Escolha uma opção válida.');
  return valor;
}
export function momento(valor){
  if(typeof valor!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(valor))validacao('Informe data e horário.');
  const data=new Date(valor+'-03:00');
  if(isNaN(data)||data>Date.now()+60000||data.getFullYear()<2000||new Date(+data-10800000).toISOString().slice(0,16)!==valor)validacao('Confira a data e a hora de Brasília. Não use uma data futura.');
  return data;
}
export function relato(b){
  const local=opcao(b.local,['Na unidade','No trajeto','Outro local']);
  const telefone=limpar(b.telefone,20).replace(/\D/g,'');
  if(!/^(55)?\d{10,11}$/.test(telefone))validacao('Confira o telefone com DDD.');
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.inicio))validacao('Informe o horário de início da jornada.');
  const saude=opcao(b.saude,saudes);
  return {lider:limpar(b.lider),telefone,colaborador:limpar(b.colaborador),matricula:limpar(b.matricula,40),
    cliente:limpar(b.cliente),cr:limpar(b.cr,40),inicio:b.inicio,local,ponto:limpar(b.ponto,400),
    cidade:limpar(b.cidade,120,local==='No trajeto'),descricao:limpar(b.descricao,3000),
    parte:limpar(b.parte),lado:opcao(b.lado,['Direito','Esquerdo','Ambos','Não se aplica','A confirmar']),
    atendimento:limpar(b.atendimento,300),saude,observacao:limpar(b.observacao,800,false),
    testemunhas:limpar(b.testemunhas,500),obito:opcao(b.obito,['Não','Sim','A confirmar'])};
}
export function tratar(b,anterior){
  if(!Array.isArray(b?.aplicaveis)||!Array.isArray(b.concluidas))validacao('Confira as tratativas.');
  const etapa=opcao(b.etapa,etapas);
  const tipo=b.tipo?opcao(b.tipo,tipos):'';
  const concluidas=medidas.filter(m=>b.concluidas?.includes(m));
  const cat=b.cat?momento(b.cat):null;
  if(concluidas.includes('CAT')&&!cat)validacao('Registre a data de emissão da CAT.');
  if(!concluidas.includes('CAT')&&cat)validacao('Marque a CAT como concluída ou retire a data.');
  if(anterior.classificado&&!tipo)validacao('Mantenha a classificação ou selecione outro tipo.');
  if(etapa==='Encerrado'&&!tipo)validacao('Classifique o caso antes de encerrar.');
  const pendentes=medidas.filter(m=>b.aplicaveis?.includes(m)&&!concluidas.includes(m));
  if(etapa==='Encerrado'&&pendentes.length)validacao('Há tratativas aplicáveis pendentes.');
  if(etapa==='Encerrado'&&anterior.dados.obito==='Sim'&&!cat)validacao('Registre a emissão da CAT.');
  if(cat&&cat<new Date(anterior.ocorrido))validacao('A data da CAT deve ser posterior à ocorrência.');
  return {etapa,tipo,concluidas,aplicaveis:medidas.filter(m=>b.aplicaveis?.includes(m)||concluidas.includes(m)),
    cat:b.cat||'',responsavel:limpar(b.responsavel,160,etapa!=='Recebido'),
    saude:opcao(b.saude,saudes),nota:limpar(b.nota,2500,etapa==='Encerrado'||etapa==='Aguardando complemento')};
}
