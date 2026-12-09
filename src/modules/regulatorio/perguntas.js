const normalizar=texto=>String(texto??'').normalize('NFD').replace(/\p{M}/gu,'')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

const informativas=new Set([
  'qual o posto de servico',
  'qual e o posto de servico',
  'o posto e patrimonial ou vspp',
  'qual tipo de uniforme',
  'o contrato possui servicos de vigilancia e controle de acesso simultaneos',
  'observacao',
]);

export function perguntaPodeGerarNC(descricao){
  const pergunta=normalizar(descricao);
  return Boolean(pergunta&&!informativas.has(pergunta)&&
    !/^informe (?:o a |o |a )?responsavel pelo aten?dimento\b/.test(pergunta));
}
