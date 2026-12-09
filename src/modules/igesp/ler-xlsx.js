import { posix } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { promisify } from 'node:util';
import yauzl from 'yauzl';
import { SaxesParser } from 'saxes';
import { cpfNormalizado, normalizar } from './comparar.js';

const abrirZip = promisify(yauzl.open);
const tabelas = new Set(['CPF', 'NOME', 'DT DEMISSAO', 'DATA DEMISSAO', 'DEMISSAO', 'DT RESCISAO', 'DATA RESCISAO']);

function abrirEntradas(zip) {
  return new Promise((resolve, reject) => {
    const entradas = new Map();
    zip.on('error', reject);
    zip.on('entry', item => {
      entradas.set(item.fileName, item);
      if (entradas.size > 5000) {
        zip.close();
        reject(new Error('A planilha contém partes demais.'));
      } else {
        zip.readEntry();
      }
    });
    zip.once('end', () => resolve(entradas));
    zip.readEntry();
  });
}

async function lerXml(zip, entrada, maximo, handlers) {
  if (!entrada) throw new Error('A planilha está incompleta.');
  if (entrada.uncompressedSize > maximo) throw new Error('O conteúdo descompactado da planilha excede o limite do IGESP.');
  const stream = await promisify(zip.openReadStream.bind(zip))(entrada);
  const parser = new SaxesParser();
  for (const [evento, handler] of Object.entries(handlers)) parser.on(evento, handler);
  parser.on('doctype', () => { throw new Error('A planilha contém XML não aceito pelo IGESP.'); });
  const decoder = new StringDecoder('utf8');
  for await (const parte of stream) parser.write(decoder.write(parte));
  parser.write(decoder.end()).close();
}

function ehData(v) {
  return /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/. -]\d{1,2}[/. -]\d{4})(?:$|[ T])/.test(v);
}

async function textosCompartilhados(zip, entradas, efetivos, candidatos) {
  const textos = new Map();
  const entrada = entradas.get('xl/sharedStrings.xml');
  if (!entrada) return textos;
  let indice = 0;
  let coletando = false;
  let valor = '';
  await lerXml(zip, entrada, 128 * 1024 ** 2, {
    opentag(tag) {
      if (tag.name === 'si') valor = '';
      if (tag.name === 't') coletando = true;
    },
    text(texto) { if (coletando) valor += texto; },
    closetag(tag) {
      if (tag.name === 't') coletando = false;
      if (tag.name !== 'si') return;
      const limpo = valor.trim();
      if (!efetivos || tabelas.has(normalizar(limpo)) || ehData(limpo) ||
          (/\d/.test(limpo) && candidatos.has(cpfNormalizado(limpo)))) textos.set(indice, valor);
      indice++;
    },
  });
  return textos;
}

function numeroColuna(referencia) {
  const letras = referencia?.match(/^[A-Z]+/)?.[0] ?? '';
  let numero = 0;
  for (const letra of letras) numero = numero * 26 + letra.charCodeAt(0) - 64;
  return numero - 1;
}

async function resolverAba(zip, entradas, efetivos) {
  const abas = [];
  const relacoes = new Map();
  const maxMeta = 4 * 1024 ** 2;
  await lerXml(zip, entradas.get('xl/workbook.xml'), maxMeta, {
    opentag({ name, attributes }) {
      if (name === 'sheet') abas.push({ nome: attributes.name, id: attributes['r:id'] });
    },
  });
  await lerXml(zip, entradas.get('xl/_rels/workbook.xml.rels'), maxMeta, {
    opentag({ name, attributes }) {
      if (name === 'Relationship' && attributes.Type?.endsWith('/worksheet') && attributes.TargetMode !== 'External') {
        const caminho = attributes.Target ?? '';
        relacoes.set(attributes.Id, caminho.startsWith('/') ? caminho.slice(1) : posix.normalize(posix.join('xl', caminho)));
      }
    },
  });
  const folha = efetivos && abas.find(aba => normalizar(aba.nome) === 'EFETIVOS') || abas[0];
  return entradas.get(relacoes.get(folha?.id));
}

const ehDemissao = valor => /^(?:(?:DT|DATA) )?(?:DEMISSAO|RESCISAO)(?:$| )/.test(normalizar(valor));

export async function lerXlsx(caminho, documentos) {
  const efetivos = Array.isArray(documentos);
  const candidatos = new Set(documentos);
  const zip = await abrirZip(caminho, { lazyEntries: true, autoClose: false });
  try {
    const entradas = await abrirEntradas(zip);
    const folha = await resolverAba(zip, entradas, efetivos);
    const compartilhados = await textosCompartilhados(zip, entradas, efetivos, candidatos);
    const grade = efetivos ? [['CPF', 'Dt Demissão']] : [];
    const encontrados = new Map();
    let linha = [], cabecalho = false, colunaCpf = -1, colunaDemissao = -1;
    let posicao = -1, tipo = '', coletando = false, valor = '';
    let contagem = 0, largura = 0, letraCpf = '', letraDemissao = '';
    await lerXml(zip, folha, (efetivos ? 1200 : 180) * 1024 ** 2, {
      opentag({ name, attributes }) {
        if (name === 'row') {
          linha = [];
          if (++contagem > (efetivos ? 600001 : 100001)) throw new Error('O arquivo excede o limite de linhas do IGESP.');
        } else if (name === 'c') {
          posicao = (efetivos && cabecalho &&
            !attributes.r?.startsWith(letraCpf) && !attributes.r?.startsWith(letraDemissao))
            ? -1 : numeroColuna(attributes.r);
          if (!efetivos && posicao >= 200) throw new Error('O arquivo do Portal contém mais de 200 colunas.');
          tipo = attributes.t;
          valor = '';
        } else if (posicao >= 0 && (name === 'v' || (name === 't' && tipo === 'inlineStr'))) {
          coletando = true;
        }
      },
      text(texto) { if (coletando) valor += texto; },
      closetag({ name }) {
        if (name === 'v' || name === 't') coletando = false;
        if (name === 'c') {
          if (posicao >= 0 && (!efetivos || !cabecalho || posicao === colunaCpf || posicao === colunaDemissao)) {
            linha[posicao] = tipo === 's' ? compartilhados.get(Number(valor)) ?? '' : valor;
          }
          posicao = -1;
        } else if (name === 'row' && linha.some(Boolean)) {
          if (!efetivos) {
            largura = Math.max(largura, linha.length);
            grade.push(linha);
          } else if (!cabecalho) {
            colunaCpf = linha.findIndex(celula => normalizar(celula) === 'CPF');
            colunaDemissao = linha.findIndex(ehDemissao);
            if (colunaCpf >= 0 && colunaDemissao >= 0) {
              cabecalho = true;
              letraCpf = letrasColuna(colunaCpf);
              letraDemissao = letrasColuna(colunaDemissao);
            } else if (contagem >= 10) {
              throw new Error('Efetivos: não encontrei as colunas CPF e Dt Demissão.');
            }
          } else {
            const cpf = cpfNormalizado(linha[colunaCpf]);
            const data = dataPlanilha(linha[colunaDemissao]);
            if (cpf && candidatos.has(cpf) && data && data > (encontrados.get(cpf) ?? '')) encontrados.set(cpf, data);
          }
        }
      },
    });
    if (efetivos && !cabecalho) throw new Error('Efetivos: não encontrei as colunas CPF e Dt Demissão.');
    if (efetivos) return grade.concat([...encontrados]);
    if (grade.length < 2) throw new Error('Portal GPS: a planilha precisa de cabeçalho e dados.');
    grade[0] = Array.from({ length: largura }, (_, indice) => grade[0][indice] ?? '');
    return grade;
  } finally {
    zip.close();
  }
}

function letrasColuna(indice) {
  let letras = '';
  for (let i = indice + 1; i > 0; i = Math.floor((i - 1) / 26)) letras = String.fromCharCode(65 + (i - 1) % 26) + letras;
  return letras;
}

export function dataPlanilha(valor) {
  const texto = String(valor ?? '').trim();
  let data;
  if (/^\d{4}-\d\d-\d\d(?:$|[ T])/.test(texto)) data = texto.slice(0, 10);
  else {
    const br = /^(\d\d?)[/.-](\d\d?)[/.-](\d{4})(?:$|[ T])/.exec(texto);
    if (br) data = br[3] + '-' + br[2].padStart(2, '0') + '-' + br[1].padStart(2, '0');
    if (/^\d{5}(?:\.\d+)?$/.test(texto)) {
      data = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(texto)) * 86400000).toISOString().slice(0, 10);
    }
  }
  if (!data) return null;
  const dia = new Date(data + 'T00:00:00Z');
  return Number.isFinite(+dia) && dia.toISOString().startsWith(data) ? data : null;
}
