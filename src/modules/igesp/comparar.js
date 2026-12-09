export const tipos = ['portal_sem_gesp', 'gesp_sem_portal', 'situacao'];
export const listas = ['suspensao', 'fora_gesp', 'manter_gesp'];
export const normalizar = valor => String(valor ?? '').normalize('NFKD').replace(/\p{M}/gu, '').trim().toUpperCase();

export function cpfNormalizado(valor) {
  const texto = String(valor ?? '').trim();
  if (!texto) return null;
  const numerico = /^\d+(?:[.,]\d+)?[eE][+-]?\d+$/.test(texto) || /^\d+\.0+$/.test(texto);
  const digitos = numerico ? String(Number(texto.replace(',', '.'))) : texto.replace(/\D/g, '');
  if (!/^\d{1,11}$/.test(digitos)) return null;
  return digitos.padStart(11, '0').replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
}

function coluna(objeto, nomes) {
  const candidatas = Object.keys(objeto).map(chave => [chave, normalizar(chave)]);
  for (const exata of [true, false]) {
    for (const nome of nomes) {
      const encontrado = candidatas.find(([, chave]) => exata ? chave === nome : chave.startsWith(nome));
      if (encontrado) return encontrado[0];
    }
  }
}

function dados(grade, origem, filtros = {}) {
  if (!Array.isArray(grade) || grade.length < 1 || grade.length > 100001 || !Array.isArray(grade[0]) || grade[0].length > 200 || grade[0].some(celula => celula != null && !['string', 'number'].includes(typeof celula))) {
    throw new Error(`${origem}: informe uma tabela com cabeçalho e até 100 mil linhas e 200 colunas.`);
  }
  const inicial = ['CPF', 'Diretor', 'Descricao Funcao'];
  const originais = grade[0];
  const nomes = new Set();
  const cabecalho = originais.map((celula, posicao) => {
    let nome = String(celula ?? '').replace(/\0/g, '').trim().replace(/^\uFEFF/, '');
    if ((!nome || /^Unnamed/i.test(nome)) && origem === 'Portal GPS') {
      const candidato = inicial[posicao];
      if (candidato && !originais.some(col => normalizar(col) === normalizar(candidato))) nome = candidato;
    }
    nome = nome || `Coluna ${posicao + 1}`;
    let unico = nome;
    let indice = 2;
    while (nomes.has(unico) || ['__proto__', 'constructor', 'prototype'].includes(unico)) unico = `${nome} (${indice++})`;
    nomes.add(unico);
    return unico;
  });
  const molde = Object.fromEntries(cabecalho.map(chave => [chave, null]));
  const empresa = coluna(molde, ['EMPRESA', 'COD EMPRESA']);
  const filial = coluna(molde, ['FILIAL', 'COD FILIAL']);
  const cargo = coluna(molde, ['CARGO', 'DESCRICAO CARGO', 'DESCRICAO FUNCAO', 'FUNCAO']);
  if (origem === 'GESP' && empresa && filial) throw new Error('O arquivo do GESP parece ser do Portal GPS. Confira o segundo campo.');
  const cpf = coluna(molde, ['CPF']) ?? (origem === 'Portal GPS' || origem === 'GESP' ? undefined : cabecalho[0]);
  if (!cpf) throw new Error(`${origem}: coluna CPF não encontrada.`);
  const filtroEmpresa = new Set((filtros.empresas ?? []).map(valor => valor.replace(/^0+/, '')));
  const filtroFilial = new Set((filtros.filiais ?? []).map(normalizar));
  const filtroCargo = normalizar(filtros.cargo);
  const chaveEmpresa = valor => String(valor ?? '').trim().replace(/^0+/, '');
  const registros = new Map();
  for (const linha of grade.slice(1)) {
    if (!Array.isArray(linha) || linha.length > 200 || linha.some(celula => celula != null && !['string', 'number'].includes(typeof celula))) {
      throw new Error(`${origem}: há uma linha inválida na tabela.`);
    }
    const item = Object.fromEntries(cabecalho.map((chave, posicao) => [chave, String(linha[posicao] ?? '').replace(/\0/g, '').trim()]));
    if (origem === 'Portal GPS') {
      if (empresa && filtroEmpresa.size && !filtroEmpresa.has(chaveEmpresa(item[empresa]))) continue;
      if (filial && filtroFilial.size && !filtroFilial.has(normalizar(item[filial]))) continue;
      if (cargo && filtroCargo && !normalizar(item[cargo]).includes(filtroCargo)) continue;
    }
    const documento = cpfNormalizado(item[cpf]);
    if (!documento || registros.has(documento)) continue;
    delete item[cpf];
    delete item.CPF;
    registros.set(documento, { CPF: documento, ...item });
  }
  return new Map([...registros].sort(([a], [b]) => a.localeCompare(b)));
}

export function tratarLista(grade, origem = 'Lista de exceção') {
  return [...dados(grade, origem).values()];
}

const valor = (dados, nomes) => dados[coluna(dados, nomes)] ?? '';
const dtAdmissao = item => valor(item, ['DT ADMISSAO', 'DATA ADMISSAO', 'ADMISSAO']);
const dtDemissao = item => valor(item, ['DT DEMISSAO', 'DATA DEMISSAO', 'DEMISSAO', 'DT RESCISAO', 'DATA RESCISAO']);

function dia(valor) {
  if (/^\d{5}(?:\.\d+)?$/.test(valor)) {
    return Date.UTC(1899, 11, 30) + Math.floor(Number(valor)) * 86400000;
  }
  const data = /^(\d{4})-(\d\d)-(\d\d)/.exec(valor);
  const br = /^(\d\d?)[/.-](\d\d?)[/.-](\d{4})/.exec(valor);
  if (!data && !br) return null;
  const [ano, mes, dia] = (data ? data.slice(1) : [br[3], br[2], br[1]]).map(Number);
  const utc = new Date(Date.UTC(ano, mes - 1, dia));
  return utc.getUTCMonth() === mes - 1 && utc.getUTCDate() === dia ? +utc : null;
}

export function comparar({ portal, gesp, demitidos, excecoes, filtros, hoje }) {
  const portalPorCpf = dados(portal, 'Portal GPS', filtros);
  const gespPorCpf = dados(gesp, 'GESP');
  const demitidosPorCpf = demitidos ? dados(demitidos, 'Demitidos') : new Map();
  const conjuntos = Object.fromEntries(listas.map(lista => [lista, new Set(excecoes[lista].map(item => item.CPF))]));
  const marca = (conjunto, cpf) => conjunto.has(cpf) ? cpf : '#N/D';
  const limite = dia(hoje) - filtros.dias * 86400000;
  const abas = { portal: [], gesp: [], portal_sem_gesp: [], gesp_sem_portal: [], situacao: [], ...excecoes, demitidos: [...demitidosPorCpf.values()] };
  for (const [cpf, item] of portalPorCpf) {
    const { CPF, ...campos } = item;
    const flags = { GESP: marca(gespPorCpf, cpf), 'SUSPENSÃO': marca(conjuntos.suspensao, cpf), 'FORA GESP': marca(conjuntos.fora_gesp, cpf) };
    const registro = { CPF, ...flags, ...campos, ...flags };
    abas.portal.push(registro);
    if (Object.values(flags).every(flag => flag === '#N/D')) {
      const admissao = dia(dtAdmissao(item));
      const classificacao = admissao !== null && admissao >= limite ? 'Recém-admitido'
        : coluna(item, ['DT ADMISSAO', 'DATA ADMISSAO', 'ADMISSAO']) ? 'Investigar (promovido/transferido?)' : 'Investigar';
      abas.portal_sem_gesp.push({ CPF, 'Classificação': classificacao, 'Observação': '', ...registro, 'Classificação': classificacao });
    }
    if (!gespPorCpf.has(cpf)) continue;
    const situacaoPortal = valor(item, ['SITUACAO']);
    const situacaoGesp = valor(gespPorCpf.get(cpf), ['SITUACAO']);
    const p = normalizar(situacaoPortal);
    const g = normalizar(situacaoGesp);
    let acao;
    if (/^(NORMAL|ATIVO|FERIAS)/.test(p) && g.startsWith('AFASTAD')) acao = 'Ativo no Portal / afastado no GESP → confirmar retorno com DP e ativar';
    if (p.startsWith('AFASTAD') && g.startsWith('ATIVO')) acao = 'Afastado no Portal / ativo no GESP → confirmar com DP e afastar';
    if (acao) abas.situacao.push({ CPF, 'Ação': acao, 'Situação Portal': situacaoPortal, 'Situação GESP': situacaoGesp, Nome: nomeDoRegistro(item) });
  }
  for (const [cpf, { CPF, ...campos }] of gespPorCpf) {
    const flags = { PORTAL: marca(portalPorCpf, cpf), 'MANTER GESP': marca(conjuntos.manter_gesp, cpf) };
    const registro = { CPF, ...flags, ...campos, ...flags };
    abas.gesp.push(registro);
    if (Object.values(flags).every(flag => flag === '#N/D')) {
      const demissao = dtDemissao(demitidosPorCpf.get(cpf) ?? {});
      const classificacao = demissao ? 'Demitido → excluir' : 'Investigar (transferido/desistência/promovido?)';
      abas.gesp_sem_portal.push({ CPF, 'Classificação': classificacao, 'Observação': '', 'Dt Demissão': demissao,
        ...registro, 'Classificação': classificacao, 'Dt Demissão': demissao });
    }
  }
  abas.portal_sem_gesp.sort((a, b) => (dia(dtAdmissao(b)) ?? -Infinity) - (dia(dtAdmissao(a)) ?? -Infinity));
  return {
    abas,
    resumo: Object.fromEntries(['portal', 'gesp', ...tipos].map(aba => [aba, abas[aba].length])),
  };
}

export const nomeDoRegistro = item => valor(item, ['NOME', 'VIGILANTE', 'COLABORADOR']);
