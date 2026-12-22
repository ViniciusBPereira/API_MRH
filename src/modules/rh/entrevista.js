const cargos='ADMINISTRATIVO|ASCENSORISTA|ATENDENTE|AJUDANTE DE COZINHA|AUXILIAR DE LIMPEZA|AUXILIAR DE MONITORAMENTO|AUXILIAR DE SERVIÇOS GERAIS|AUXILIAR TÉCNICO|BARISTA|BOMBEIRO(A) CIVIL|BOMBEIRO(A) CIVIL DE HELIPONTO|CONTROLADOR(A) DE ACESSO|CONFERENTE|COPEIRO(A)|ENCARREGADO(A) DE LIMPEZA|FISCAL DE PISO|JARDINEIRO(A)|JOVEM APRENDIZ|LÍDER DE LIMPEZA|LIMPADOR(A) DE VIDROS|MANUTENÇÃO|MANOBRISTA|MENSAGEIRO(A)|OPERADOR(A) DE MONITORAMENTO|PORTEIRO(A)|RECEPCIONISTA|RECEPCIONISTA BILÍNGUE|SUPERVISOR(A) DE LIMPEZA|SUPERVISOR(A) DE SEGURANÇA|SUPERVISOR(A) OPERACIONAL|SUPERVISOR(A) DE MANUTENÇÃO|TEC. DE MANUTENÇÃO|TEC. SEG. DO TRABALHO|VIGILANTE|VIGILANTE CONDUTOR|VIGILANTE LÍDER|VIGILANTE MONITORAMENTO|VIGILANTE VSPP|VENDEDOR(A)|INSTALADOR(A) DE SISTEMAS|OFICIAL DE MANUTENÇÃO|ESTAGIÁRIO(A)'.split('|');
const tipos=['1 - Dispensa com aviso trabalhado','2 - Dispensa com aviso indenizado','3 - Pedido de demissão com aviso de 30 dias','4 - Pedido de demissão sem aviso','6 - Dispensa por justa causa','7 - Dispensa antes do término do contrato','8 - Dispensa por término do contrato','11 - Pedido de demissão antes do término da experiência','12 - Mútuo acordo'];
const motivos=['Relacionamento com o gestor','Relacionamento com a equipe','Acolhimento – orientação inicial','Acolhimento em local inadequado','Acolhimento – não gostei da atividade','Crescimento profissional','Problemas de saúde','Horário de trabalho','Desmobilização','Insatisfação salarial','Distância de casa','Mudança de cidade','Motivos familiares ou pessoais','Incompatibilidade com horário ou escala de trabalho','Não fui informado(a) sobre o motivo do desligamento'];
const melhorias=['Acolhimento e integração','Comunicação entre liderança e colaborador','Remuneração e benefícios','Escala e horário de trabalho','Condições e estrutura do posto de trabalho','Treinamento e capacitação','Oportunidades de crescimento','Melhor alinhamento entre contratação e atividades','Maior suporte da liderança'];
const tempo=['Até 3 meses','Até 1 ano','De 1 a 3 anos','Acima de 3 anos'];
const sim=['Sim','Não'],bom=['Bom','Ruim'];
export const questoes=[
  ['genero','Gênero',['Feminino','Masculino']],
  ['escala','Qual era a sua escala?',null,true],
  ['horario','Qual era o seu horário de trabalho?',null,true],
  ['funcao','Qual era a sua função?',cargos],
  ['posto','Em qual posto você atuava?',null,true],
  ['tempo','Quanto tempo você trabalhou no Grupo GPS?',tempo],
  ['recepcao','Como foi a recepção nos primeiros dias?',bom],
  ['treinamento','Recebeu treinamento e orientação no início das atividades?',sim],
  ['atividades','As atividades correspondiam às informações recebidas na seleção e na contratação?',bom],
  ['lideranca','Como você avalia a capacidade da liderança de orientar, esclarecer dúvidas e apoiar a execução do trabalho?',bom],
  ['relacao','Como era o relacionamento com seus líderes, encarregados e supervisores?',bom],
  ['materiais','Como você avalia os EPIs, uniformes e materiais de trabalho disponibilizados?',bom],
  ['estrutura','Como você avalia as condições estruturais do seu local de trabalho?',['Boa','Ruim']],
  ['tipo','Qual foi o tipo de desligamento?',tipos],
  ['esclarecido','O motivo apresentado foi esclarecido de forma compreensível?',sim],
  ['motivo','Qual foi o motivo do desligamento?',motivos],
  ['retorno','Retornaria ao Grupo GPS em uma nova oportunidade?',sim],
  ['melhoria','Na sua opinião, qual aspecto do Grupo GPS mais precisa de melhoria?',melhorias],
  ['indicacao','Indicaria o Grupo GPS para alguém?',sim],
  ['comentario','Gostaria de compartilhar alguma sugestão, experiência ou informação adicional sobre seu período no Grupo GPS?',null,true]
];
export const dispensa=tipo=>Boolean(tipo)&&!['3','4','5','11','17'].includes(tipo.split(' ')[0]);
export function permanencia(inicio,fim){
  if(!inicio||!fim||inicio>fim)return '';
  const [a,m,d]=inicio.split('-').map(Number);
  const ate=n=>new Date(Date.UTC(a,m-1+n,Math.min(d,new Date(Date.UTC(a,m+n,0)).getUTCDate()))).toISOString().slice(0,10);
  return tempo[fim<=ate(3)?0:fim<=ate(12)?1:fim<=ate(36)?2:3];
}
export function formulario(d){
  const codigo=({5:4,16:1,17:3})[d.codigo]||d.codigo;
  const tipo=tipos.find(t=>t.startsWith(codigo+' - '))||d.tipo;
  const iniciais={funcao:d.funcao,posto:d.posto,tempo:d.tempo,tipo};
  const perguntas=questoes.map(([id,titulo,opcoes,opcional])=>({
    id,titulo,opcional:Boolean(opcional),opcoes:opcoes&&iniciais[id]&&!opcoes.includes(iniciais[id])?[iniciais[id],...opcoes]:opcoes
  }));
  return {primeiroNome:d.nome.split(' ')[0],iniciais,perguntas};
}
export function validar(d,respostas){
  const resultado={};
  for(const {id,titulo,opcoes,opcional} of formulario(d).perguntas){
    if(id==='esclarecido'&&!dispensa(resultado.tipo))continue;
    const v=respostas?.[id]??'';
    if(typeof v!=='string'||v.includes('\0')||v.length>(id==='comentario'?2000:250)||
      (!opcional&&!v.trim())||(opcoes&&!opcoes.includes(v)))throw new Error('Confira a resposta de “'+titulo+'”');
    resultado[id]=v.trim();
  }
  return resultado;
}
