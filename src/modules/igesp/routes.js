import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { Router } from 'express';
import multer from 'multer';
import pool from '../../config/db.js';
import { permit } from '../../platform/auth.js';
import { comparar, cpfNormalizado, listas, nomeDoRegistro, tipos, tratarLista } from './comparar.js';
import { notificacoes, notificarEmSegundoPlano } from './notificacoes.js';

export const igesp = Router();
const versao = '1.1';
const termo = readFileSync(new URL('./termo.txt', import.meta.url), 'utf8');
const hashTermo = createHash('sha256').update(termo).digest('hex');
const finais = ['Resolvido', 'Não se aplica'];
const aguardando = 'Aguardando aprovação';
const abasValidas = ['portal', 'gesp', ...tipos, ...listas, 'demitidos'];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const tamanhoMb = 12;
const tamanhoArquivoMb = 110;
const receber = multer({
  storage: multer.diskStorage({}),
  limits: { fileSize: tamanhoArquivoMb * 1024 * 1024, files: 3, fields: 4, parts: 8, fieldSize: 4096 },
}).fields([{ name: 'portal', maxCount: 1 }, { name: 'gesp', maxCount: 1 }, { name: 'demitidos', maxCount: 1 }, { name: 'lista', maxCount: 1 }]);

const erro = (res, status, mensagem) => res.status(status).json({ mensagem });
const texto = (valor, tamanho) => typeof valor === 'string' ? valor.replace(/\0/g, '').trim().slice(0, tamanho) : '';
const permissao = feature => permit('regulatorio', feature);

async function temAceite(id) {
  const result = await pool.query('SELECT 1 FROM igesp_aceites WHERE usuario_id=$1 AND versao=$2 AND hash_termo=$3', [id, versao, hashTermo]);
  return result.rowCount > 0;
}

async function transacao(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function auditar(client, usuario, acao, alvo, dados = {}) {
  return client.query('INSERT INTO igesp_auditoria (usuario_id,acao,alvo,dados) VALUES($1,$2,$3,$4)', [usuario.id, acao, alvo, dados]);
}

function receberPlanilhas(req, res, next) {
  receber(req, res, error => {
    if (error?.code === 'LIMIT_FILE_SIZE') return erro(res, 413, 'O arquivo excede 110 MB. Exporte uma versão menor e tente novamente.');
    if (error) return erro(res, 400, 'Envie um arquivo para cada campo de importação.');
    next();
  });
}

const comArquivos = handler => async (req, res) => {
  try {
    await handler(req, res);
  } finally {
    await Promise.allSettled(Object.values(req.files ?? {}).flat().map(arquivo => unlink(arquivo.path)));
  }
};

async function grade(req, campo, obrigatorio = true) {
  const arquivo = req.files?.[campo]?.[0];
  if (!arquivo && !obrigatorio) return null;
  if (!arquivo) throw new Error('Informe o arquivo de ' + campo + '.');
  if (arquivo.size > tamanhoMb * 1024 * 1024) throw new Error('Os dados tabulares de ' + campo + ' excedem 12 MB.');
  try {
    return JSON.parse(await readFile(arquivo.path, 'utf8'));
  } catch {
    throw new Error('Não foi possível ler a tabela de ' + campo + '.');
  }
}

function xlsxOriginal(arquivo) {
  return arquivo && arquivo.mimetype !== 'application/json' && /\.xls[xm]$/i.test(arquivo.originalname);
}

function lerPlanilhas({ portal, efetivos, documentos }) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./ler-planilhas-worker.js', import.meta.url), {
      workerData: { portal, efetivos, documentos }, resourceLimits: { maxOldGenerationSizeMb: 256 },
      execArgv: [],
    });
    let resposta;
    let expirou = false;
    const timer = setTimeout(() => {
      expirou = true;
      void worker.terminate();
    }, 360000);
    worker.once('message', dados => { resposta = dados; });
    worker.once('error', error => {
      console.error('[GESP] Leitura em segundo plano:', error.code || error.name);
    });
    worker.once('exit', code => {
      clearTimeout(timer);
      if (expirou) {
        reject(new Error('A leitura das planilhas excedeu seis minutos. Exporte um período menor e tente novamente.'));
      } else if (resposta?.erro) {
        reject(new Error(resposta.erro));
      } else if (code === 0 && resposta?.resultado) {
        resolve(resposta.resultado);
      } else {
        reject(new Error('A leitura da planilha foi interrompida. Confira se o arquivo está completo e tente novamente.'));
      }
    });
  });
}

igesp.use(permissao('gesp'));

igesp.get('/termo', async (req, res) => {
  res.json({ versao, hash: hashTermo, texto: termo, aceito: await temAceite(req.user.id) });
});

igesp.post('/termo', async (req, res) => {
  if (req.body?.versao !== versao || req.body?.hash !== hashTermo) return erro(res, 409, 'O termo foi atualizado. Recarregue a página.');
  const assinatura = texto(req.body.assinatura, 120);
  if (assinatura.length < 3 || assinatura.toLocaleLowerCase('pt-BR') !== req.user.nome.trim().slice(0, 120).toLocaleLowerCase('pt-BR')) {
    return erro(res, 400, 'Confirme a assinatura com o nome completo da sua conta.');
  }
  await transacao(async client => {
    const result = await client.query(`INSERT INTO igesp_aceites(usuario_id,versao,hash_termo,assinatura,ip,user_agent)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(usuario_id,versao) DO NOTHING`,
    [req.user.id, versao, hashTermo, assinatura, texto(req.ip, 64), texto(req.get('user-agent'), 400)]);
    if (result.rowCount) await auditar(client, req.user, 'termo_aceito', versao, { hash: hashTermo });
  });
  res.sendStatus(204);
});

igesp.use(async (req, res, next) => {
  if (!(await temAceite(req.user.id))) return erro(res, 403, 'Aceite o termo de responsabilidade para acessar o GESP.');
  next();
});

igesp.get('/conferencias', async (_req, res) => {
  const { rows } = await pool.query(`SELECT c.id,c.criada_em,c.arquivos,c.resumo,u.nome AS usuario
    FROM igesp_conferencias c JOIN platform_users u ON u.id=c.usuario_id
    WHERE c.arquivada_em IS NULL ORDER BY c.criada_em DESC LIMIT 500`);
  res.json(rows);
});

igesp.post('/conferencias', receberPlanilhas, comArquivos(async (req, res) => {
  const separar = valor => texto(valor, 500).split(',').map(v => v.trim()).filter(Boolean);
  const { empresas = '54', filiais = '2V,Z0', cargo = 'VIGIL', dias = '30' } = req.body ?? {};
  const filtros = {
    empresas: separar(empresas), filiais: separar(filiais),
    cargo: texto(cargo, 120), dias: Number(dias),
  };
  if (!Number.isInteger(filtros.dias) || filtros.dias < 1 || filtros.dias > 365) {
    return erro(res, 400, 'Informe de 1 a 365 dias para a classificação de recém-admitidos.');
  }
  let portal, gesp, demitidos;
  try {
    gesp = await grade(req, 'gesp');
    const portalOriginal = req.files?.portal?.[0];
    const efetivosOriginal = req.files?.demitidos?.[0];
    const portalXlsx = xlsxOriginal(portalOriginal);
    const efetivosXlsx = xlsxOriginal(efetivosOriginal);
    if (portalXlsx && portalOriginal.size > 25 * 1024 ** 2) {
      throw new Error('Portal GPS: envie um XLSX de até 25 MB. Exporte um período menor e tente novamente.');
    }
    const tabelas = portalXlsx || efetivosXlsx ? await lerPlanilhas({
      portal: portalXlsx ? portalOriginal.path : null,
      efetivos: efetivosXlsx ? efetivosOriginal.path : null,
      documentos: efetivosXlsx ? tratarLista(gesp, 'GESP').map(item => item.CPF) : [],
    }) : {};
    portal = tabelas.portal ?? await grade(req, 'portal');
    demitidos = tabelas.demitidos ?? await grade(req, 'demitidos', false);
  } catch (e) { return erro(res, 400, e.message); }
  const { rows: regras } = await pool.query('SELECT lista,cpf,nome,observacao FROM igesp_excecoes ORDER BY cpf');
  const excecoes = Object.fromEntries(listas.map(lista => [lista, regras.filter(r => r.lista === lista)
    .map(r => ({ CPF: r.cpf, Nome: r.nome, 'Observação': r.observacao }))]));
  const hoje = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  let resultado;
  try {
    resultado = comparar({ portal, gesp, demitidos, excecoes, filtros, hoje });
  } catch (e) { return erro(res, 400, e.message); }
  const { abas, resumo } = resultado;
  if (!resumo.portal || !resumo.gesp) {
    return erro(res, 400, 'Os arquivos do Portal e do GESP precisam conter dados válidos após os filtros. Confira os CPFs e as regras selecionadas.');
  }
  const id = randomUUID();
  const arquivos = Object.fromEntries(['portal', 'gesp', 'demitidos'].flatMap(campo =>
    req.files[campo] ? [[campo, texto(req.files[campo][0].originalname, 255)]] : []));
  await transacao(async client => {
    await client.query('INSERT INTO igesp_conferencias(id,usuario_id,arquivos,filtros,resumo) VALUES($1,$2,$3,$4,$5)',
      [id, req.user.id, arquivos, filtros, resumo]);
    for (const [aba, registros] of Object.entries(abas)) {
      await client.query('INSERT INTO igesp_abas(conferencia_id,aba,dados) VALUES($1,$2,$3)', [id, aba, JSON.stringify(registros)]);
    }
    for (const tipo of tipos) {
      const registros = abas[tipo].map(r => ({ cpf: r.CPF, nome: nomeDoRegistro(r), classificacao: r['Classificação'] || r['Ação'] }));
      if (!registros.length) continue;
      const linhas = JSON.stringify(registros);
      await client.query(`INSERT INTO igesp_casos(tipo,cpf) SELECT $1,cpf
        FROM jsonb_to_recordset($2::jsonb) AS x(cpf text) ORDER BY cpf ON CONFLICT DO NOTHING`, [tipo, linhas]);
      await client.query(`INSERT INTO igesp_conferencia_casos(conferencia_id,tipo,cpf,nome,classificacao)
        SELECT $1,$2,cpf,nome,classificacao FROM jsonb_to_recordset($3::jsonb) AS x(cpf text,nome text,classificacao text)`,
      [id, tipo, linhas]);
    }
    await auditar(client, req.user, 'conferencia_criada', id, { resumo });
  });
  res.status(201).json({ id, resumo });
  notificarEmSegundoPlano(id, req.user);
}));

igesp.param('id', (req, res, next, id) => uuid.test(id) ? next() : erro(res, 404, 'Conferência não encontrada.'));

igesp.get('/conferencias/:id/casos', async (req, res) => {
  const busca = texto(req.query.busca, 150);
  const tipo = tipos.includes(req.query.tipo) ? req.query.tipo : null;
  const status = texto(req.query.status, 30);
  const pagina = Math.max(1, Math.min(10000, Number.parseInt(req.query.pagina, 10) || 1));
  const { rows } = await pool.query(`SELECT c.*,v.nome AS validador,a.nome AS aprovador,r.nome,r.classificacao,
    COUNT(*) OVER()::int AS total
    FROM igesp_conferencia_casos r JOIN igesp_casos c USING(tipo,cpf)
    JOIN igesp_conferencias h ON h.id=r.conferencia_id AND h.arquivada_em IS NULL
    LEFT JOIN platform_users v ON v.id=c.validador_id LEFT JOIN platform_users a ON a.id=c.aprovador_id
    WHERE r.conferencia_id=$1 AND ($2::text IS NULL OR r.tipo=$2)
      AND ($3='' OR c.status=$3)
      AND ($4='' OR strpos(lower(COALESCE(r.nome,'') || ' ' || r.cpf || ' ' || regexp_replace(r.cpf,'[^0-9]','','g')),lower($4))>0)
    ORDER BY r.tipo,r.cpf LIMIT 50 OFFSET $5`, [req.params.id, tipo, status, busca, (pagina - 1) * 50]);
  res.json({ casos: rows.map(({ total, ...caso }) => caso), total: rows[0]?.total || 0 });
});

igesp.get('/conferencias/:id/indicadores', async (req, res) => {
  const { rows } = await pool.query(`SELECT c.status,COUNT(*)::int AS quantidade
    FROM igesp_conferencia_casos r JOIN igesp_casos c USING(tipo,cpf)
    JOIN igesp_conferencias h ON h.id=r.conferencia_id AND h.arquivada_em IS NULL
    WHERE r.conferencia_id=$1 GROUP BY c.status`, [req.params.id]);
  res.json(Object.fromEntries(rows.map(r => [r.status, r.quantidade])));
});

igesp.get('/conferencias/:id/export', async (req, res) => {
  const { rows } = await pool.query(`SELECT a.aba,a.dados FROM igesp_conferencias c JOIN igesp_abas a ON a.conferencia_id=c.id
    WHERE c.id=$1 AND c.arquivada_em IS NULL AND a.aba=ANY($2)`, [req.params.id, abasValidas]);
  if (!rows.length) return erro(res, 404, 'Conferência não encontrada.');
  await auditar(pool, req.user, 'conferencia_exportada', req.params.id);
  res.json(Object.fromEntries(rows.map(r => [r.aba, r.dados])));
});

igesp.delete('/conferencias/:id', permissao('gesp_gerenciar'), async (req, res) => {
  const result = await transacao(async client => {
    const result = await client.query('UPDATE igesp_conferencias SET arquivada_em=now() WHERE id=$1 AND arquivada_em IS NULL RETURNING id', [req.params.id]);
    if (result.rowCount) await auditar(client, req.user, 'conferencia_arquivada', req.params.id);
    return result;
  });
  if (!result.rowCount) return erro(res, 404, 'Conferência não encontrada.');
  res.sendStatus(204);
});

async function gravarCaso(client, usuario, { tipo, cpf, revisao, status, aprovar, observacao, motivo }, decisao) {
  const { rows: [caso] } = await client.query('SELECT * FROM igesp_casos WHERE tipo=$1 AND cpf=$2 FOR UPDATE', [tipo, cpf]);
  if (!caso) return [404, 'Caso não encontrado.'];
  if (caso.revisao !== revisao) return [409, 'Outra pessoa atualizou o caso. Recarregue antes de tentar novamente.'];
  if (decisao && (caso.status !== aguardando || !caso.proposto)) return [409, 'Este caso não aguarda aprovação.'];
  if (decisao && caso.validador_id === usuario.id) return [403, 'A aprovação precisa ser registrada por outra pessoa.'];
  if (!decisao && caso.status === aguardando && status !== 'Em análise') {
    return [409, 'Retorne o caso para Em análise antes de editar um pedido de aprovação.'];
  }
  const novo = decisao ? (aprovar ? caso.proposto : 'Em análise') : finais.includes(status) ? aguardando : status;
  await client.query(`UPDATE igesp_casos SET status=$3,observacao=$4,proposto=$5,motivo_recusa=$6,
    validador_id=$7,aprovador_id=$8,revisao=revisao+1,atualizado_em=now() WHERE tipo=$1 AND cpf=$2`,
  [tipo, cpf, novo, decisao ? caso.observacao : observacao, novo === aguardando ? status : null,
    decisao && !aprovar ? motivo : null, decisao ? caso.validador_id : usuario.id, decisao && aprovar ? usuario.id : null]);
  await auditar(client, usuario, decisao ? (aprovar ? 'aprovacao' : 'recusa') : finais.includes(caso.status) ? 'reabertura' : 'validacao',
    `${tipo}:${cpf}`, { antes: caso.status, depois: novo, proposto: novo === aguardando ? status : caso.proposto, observacao: decisao ? caso.observacao : observacao, motivo });
}

function identificarCaso({ tipo, cpf, revisao }) {
  const documento = cpfNormalizado(cpf);
  if (!tipos.includes(tipo) || !documento || !Number.isInteger(revisao) || revisao < 0) return null;
  return { tipo, cpf: documento, revisao };
}

async function atualizarCaso(req, res, decisao) {
  const { revisao, status, aprovar, observacao: nota, motivo: justificativa } = req.body ?? {};
  const observacao = texto(nota, 1500);
  const motivo = texto(justificativa, 1500);
  const caso = identificarCaso({ ...req.params, revisao });
  if (!caso) return erro(res, 400, 'Caso ou versão inválida.');
  if (decisao && (typeof aprovar !== 'boolean' || (!aprovar && !motivo))) return erro(res, 400, 'Informe a decisão e o motivo para recusar.');
  if (!decisao && !['Pendente', 'Em análise', ...finais].includes(status)) return erro(res, 400, 'Situação inválida.');
  const falha = await transacao(client => gravarCaso(client, req.user, { ...caso, status, aprovar, observacao, motivo }, decisao));
  if (falha) return erro(res, ...falha);
  res.sendStatus(204);
}

igesp.patch('/casos/:tipo/:cpf', (req, res) => atualizarCaso(req, res, false));
igesp.patch('/casos/:tipo/:cpf/decisao', permissao('gesp_aprovar'), (req, res) => atualizarCaso(req, res, true));

igesp.post('/aprovacoes/lote', permissao('gesp_aprovar'), async (req, res) => {
  const { casos, aprovar, motivo: justificativa } = req.body ?? {};
  const motivo = texto(justificativa, 1500);
  if (typeof aprovar !== 'boolean' || (!aprovar && !motivo)) return erro(res, 400, 'Informe a decisão e o motivo para recusar.');
  if (!Array.isArray(casos) || casos.length < 1 || casos.length > 100) return erro(res, 400, 'Selecione entre 1 e 100 pedidos.');
  const selecionados = casos.map(caso => identificarCaso(caso ?? {}));
  if (selecionados.some(caso => !caso)) return erro(res, 400, 'Há um caso ou uma versão inválida.');
  const chave = caso => caso.tipo + ':' + caso.cpf;
  if (new Set(selecionados.map(chave)).size !== selecionados.length) return erro(res, 400, 'Há pedidos duplicados na seleção.');
  selecionados.sort((a, b) => chave(a).localeCompare(chave(b)));
  let falha;
  try {
    await transacao(async client => {
      for (const caso of selecionados) {
        falha = await gravarCaso(client, req.user, { ...caso, aprovar, motivo }, true);
        if (falha) throw new Error('Decisão em lote interrompida.');
      }
    });
  } catch (error) {
    if (falha) return erro(res, ...falha);
    throw error;
  }
  res.json({ quantidade: selecionados.length });
});

igesp.get('/aprovacoes', permissao('gesp_aprovar'), async (_req, res) => {
  const { rows } = await pool.query(`SELECT c.*,u.nome AS validador,info.nome,info.classificacao
    FROM igesp_casos c LEFT JOIN platform_users u ON u.id=c.validador_id
    JOIN LATERAL (
      SELECT r.nome,r.classificacao FROM igesp_conferencia_casos r
      JOIN igesp_conferencias h ON h.id=r.conferencia_id
      WHERE r.tipo=c.tipo AND r.cpf=c.cpf AND h.arquivada_em IS NULL
      ORDER BY h.criada_em DESC LIMIT 1
    ) info ON true
    WHERE c.status='Aguardando aprovação' ORDER BY c.atualizado_em LIMIT 500`);
  res.json(rows);
});

igesp.param('lista', (req, res, next, lista) => listas.includes(lista) ? next() : erro(res, 404, 'Lista não encontrada.'));

igesp.get('/excecoes/:lista', async (req, res) => {
  const { rows } = await pool.query('SELECT cpf,nome,observacao,atualizado_em FROM igesp_excecoes WHERE lista=$1 ORDER BY cpf', [req.params.lista]);
  res.json(rows);
});

igesp.post('/excecoes/:lista', permissao('gesp_gerenciar'), receberPlanilhas, comArquivos(async (req, res) => {
  let dados;
  try {
    const origem = await grade(req, 'lista', false);
    const { cpf, nome, observacao } = req.body ?? {};
    const registros = origem ? tratarLista(origem) : [{ CPF: cpfNormalizado(cpf), Nome: nome, 'Observação': observacao }];
    dados = registros.filter(r => r.CPF).map(r => ({
      cpf: r.CPF, nome: texto(nomeDoRegistro(r), 250), observacao: texto(r['Observação'] || r.Observacao || r.OBSERVACAO, 1500),
    }));
    if (!dados.length) return erro(res, 400, 'Informe ao menos um CPF válido.');
  } catch (e) { return erro(res, 400, e.message); }
  await transacao(async client => {
    await client.query(`INSERT INTO igesp_excecoes (lista,cpf,nome,observacao,usuario_id)
      SELECT $1,cpf,nome,observacao,$2 FROM jsonb_to_recordset($3::jsonb) AS x(cpf text,nome text,observacao text)
      ORDER BY cpf ON CONFLICT (lista,cpf) DO UPDATE
      SET nome=EXCLUDED.nome,observacao=EXCLUDED.observacao,usuario_id=EXCLUDED.usuario_id,atualizado_em=now()`,
    [req.params.lista, req.user.id, JSON.stringify(dados)]);
    await auditar(client, req.user, 'excecao_salva', req.params.lista, { registros: dados });
  });
  res.status(201).json({ quantidade: dados.length });
}));

igesp.delete('/excecoes/:lista/:cpf', permissao('gesp_gerenciar'), async (req, res) => {
  const cpf = cpfNormalizado(req.params.cpf);
  if (!cpf) return erro(res, 400, 'CPF inválido.');
  await transacao(async client => {
    const { rows: [item] } = await client.query('DELETE FROM igesp_excecoes WHERE lista=$1 AND cpf=$2 RETURNING cpf,nome,observacao', [req.params.lista, cpf]);
    if (item) await auditar(client, req.user, 'excecao_removida', req.params.lista, item);
  });
  res.sendStatus(204);
});

// Remoção em lote: os CPFs marcados na tela (com "Selecionar todos", a lista inteira exibida).
igesp.post('/excecoes/:lista/remover', permissao('gesp_gerenciar'), async (req, res) => {
  const lista = req.body?.cpfs;
  if (!Array.isArray(lista) || !lista.length || lista.length > 200000) return erro(res, 400, 'Selecione ao menos um CPF.');
  const cpfs = [...new Set(lista.map(cpf => cpfNormalizado(String(cpf ?? ''))).filter(Boolean))];
  if (!cpfs.length) return erro(res, 400, 'Selecione ao menos um CPF válido.');
  const removidos = await transacao(async client => {
    const { rows } = await client.query('DELETE FROM igesp_excecoes WHERE lista=$1 AND cpf=ANY($2::text[]) RETURNING cpf,nome,observacao',
      [req.params.lista, cpfs]);
    if (rows.length) await auditar(client, req.user, 'excecoes_removidas', req.params.lista, { quantidade: rows.length, registros: rows });
    return rows.length;
  });
  res.json({ quantidade: removidos });
});

igesp.get('/auditoria', permissao('gesp_aprovar'), async (req, res) => {
  const busca = texto(req.query.busca, 150);
  const { rows } = await pool.query(`SELECT a.id,a.acao,a.alvo,a.registrado_em,u.nome AS usuario,
    a.dados->>'antes' AS antes,a.dados->>'depois' AS depois,a.dados->>'motivo' AS motivo
    FROM igesp_auditoria a JOIN platform_users u ON u.id=a.usuario_id
    WHERE $1='' OR strpos(lower(a.acao || ' ' || a.alvo || ' ' || u.nome),lower($1))>0
    ORDER BY a.id DESC LIMIT 500`, [busca]);
  res.json(rows);
});

notificacoes(igesp);
