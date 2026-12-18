import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { setupDatabase } from './database.js';
import { definirEnvioOutlookParaTeste, destinoDeTeste, mascararCpf, modoEnvio, montarMensagem } from '../src/modules/igesp/notificacoes.js';

const portal = [
  ['CPF', 'Empresa', 'Filial', 'Cargo', 'Nome', 'Situação', 'Data Admissão'],
  ['000.000.000-10', '54', '2V', 'Vigilante', 'Bruno', 'Normal', '2026-11-20'],
  ['000.000.000-20', '54', 'Z0', 'Vigilante', 'Ana', 'Normal', '01/12/2026'],
];
const gesp = [['CPF', 'Nome', 'Situação'], ['000.000.000-10', 'Bruno', 'Afastado'], ['000.000.000-50', 'Carlos', 'Ativo']];

test('visão geral traz os totais e mascara o CPF', () => {
  assert.equal(mascararCpf('123.456.789-01'), '***.456.789-**');
  const casos = Array.from({ length: 12 }, (_, i) => ({ tipo: 'portal_sem_gesp', cpf: '123.456.789-' + String(i).padStart(2, '0'), nome: 'Pessoa ' + i, classificacao: 'Investigar', status: 'Pendente' }));
  casos[0].nome = '<script>alert(1)</script>';
  const { assunto, texto, html } = montarMensagem({
    nome: 'Ana', link: 'https://exemplo.test/regulatorio/igesp',
    conferencia: { criada_em: '2026-12-10T12:00:00Z', usuario: 'Gestor', arquivos: { portal: 'portal.xlsx' },
      resumo: { portal: 1200, gesp: 1180, portal_sem_gesp: 12, gesp_sem_portal: 0, situacao: 0 } },
    casos,
  });
  assert.match(assunto, /concluída · 12 pendência\(s\)/);
  assert.match(texto, /Vigilantes no Portal: 1\.200/);
  assert.match(texto, /e mais 2 na plataforma/);
  assert.match(texto, /portal\.xlsx/);
  for (const corpo of [texto, html]) {
    assert.match(corpo, /\*\*\*\.456\.789-\*\*/);
    assert.doesNotMatch(corpo, /123\.456\.789-0/);
  }
  assert.match(html, /12 pendências aguardando validação/);
  assert.match(html, /href="https:\/\/exemplo\.test\/regulatorio\/igesp"/);
  assert.match(html, /\+ 2 pendência\(s\)/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

test('conferência concluída envia a visão geral a todos com acesso ao IGESP', async t => {
  const pasta = await mkdtemp(path.join(tmpdir(), 'igesp-emails-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  Object.assign(process.env, { JWT_SECRET: 'igesp-secret-only-for-integration-testing', IGESP_EMAIL_MODO: 'arquivo', IGESP_EMAIL_PASTA: pasta });
  const db = await setupDatabase();
  t.after(() => db.close());
  for (const nome of ['018-reg-igesp', '019-igesp-notificacoes']) {
    await db.exec(await readFile(new URL(`../migrations/${nome}.sql`, import.meta.url), 'utf8'));
  }
  const { default: app } = await import('../src/app.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/regulatorio/igesp';

  async function chamar(caminho, ator, method = 'GET', dados) {
    const headers = { Authorization: 'Bearer ' + ator.token };
    if (dados && !(dados instanceof FormData)) headers['Content-Type'] = 'application/json';
    const response = await fetch(url + caminho, { method, headers, body: headers['Content-Type'] ? JSON.stringify(dados) : dados });
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  }
  function esperar(response, status) {
    assert.equal(response.status, status, JSON.stringify(response.data));
    return response.data;
  }
  async function usuario(nome, email, permissoes, { ativo = true, aceitar = true } = {}) {
    const id = randomUUID(), sessao = randomUUID();
    await db.query('INSERT INTO platform_users(id,nome,email,senha_hash,ativo,permissions) VALUES($1,$2,$3,$4,$5,$6)',
      [id, nome, email, 'teste', ativo, permissoes]);
    if (!aceitar) return null;
    await db.query("INSERT INTO platform_sessions(id,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [sessao, id]);
    const ator = { nome, token: jwt.sign({}, process.env.JWT_SECRET, { subject: id, jwtid: sessao, issuer: 'qualidade-platform', audience: 'qualidade-web' }) };
    const termo = (await chamar('/termo', ator)).data;
    esperar(await chamar('/termo', ator, 'POST', { ...termo, assinatura: nome }), 204);
    return ator;
  }
  async function aguardarEnvios(id, quantidade) {
    for (let i = 0; i < 100; i++) {
      const envios = esperar(await chamar('/conferencias/' + id + '/envios', leitor), 200);
      if (envios.length >= quantidade && envios.every(e => e.resultado.length)) return envios;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Envio automático não concluído.');
  }

  const leitor = await usuario('Leitor Teste', 'leitor@example.test', { regulatorio: ['view', 'gesp'] });
  const gestor = await usuario('Gestor Teste', 'gestor@example.test', { regulatorio: ['view', 'gesp', 'gesp_gerenciar'] });
  await usuario('Equipe NC', 'nc@example.test', { regulatorio: ['view', 'tratar'] }, { aceitar: false });
  await usuario('Inativo IGESP', 'inativo@example.test', { regulatorio: ['view', 'gesp'] }, { ativo: false, aceitar: false });

  const quem = esperar(await chamar('/destinatarios', leitor), 200);
  assert.equal(quem.modo, 'arquivo');
  assert.deepEqual(quem.destinatarios.map(d => d.email), ['gestor@example.test', 'leitor@example.test']);

  const form = new FormData();
  for (const [chave, valor] of Object.entries({ empresas: '54', filiais: '2V,Z0', cargo: 'VIGIL', dias: '30' })) form.set(chave, valor);
  for (const [chave, valor] of Object.entries({ portal, gesp })) form.set(chave, new Blob([JSON.stringify(valor)]), chave + '.csv');
  const { id } = esperar(await chamar('/conferencias', leitor, 'POST', form), 201);

  const [envio] = await aguardarEnvios(id, 1);
  assert.equal(envio.usuario, 'Leitor Teste');
  assert.deepEqual(envio.resultado.map(r => [r.email, r.ok]), [['gestor@example.test', true], ['leitor@example.test', true]]);
  const emls = async () => (await readdir(pasta)).filter(nome => nome.endsWith('.eml'));
  const arquivos = await emls();
  assert.equal(arquivos.length, 2);
  const conteudo = await readFile(path.join(pasta, arquivos.find(nome => nome.includes('leitor@example.test'))), 'utf8');
  assert.match(conteudo, /To: leitor@example\.test/);
  assert.match(conteudo, /Content-Type: text\/html/);
  assert.match(conteudo, /Vigilantes no Portal: 2/);
  assert.doesNotMatch(conteudo, /000\.000\.000-20/);
  const previa = await readFile(path.join(pasta, arquivos[0].replace(/\.eml$/, '.html')), 'utf8');
  assert.match(previa, /Conferência concluída/);

  const pedido = randomUUID();
  esperar(await chamar('/conferencias/' + id + '/notificar', leitor, 'POST', { pedido }), 403);
  esperar(await chamar('/conferencias/' + id + '/notificar', gestor, 'POST', { pedido }), 200);
  esperar(await chamar('/conferencias/' + id + '/notificar', gestor, 'POST', { pedido }), 409);
  assert.equal((await aguardarEnvios(id, 2)).length, 2);
  assert.equal((await emls()).length, 4);
  const auditoria = await db.query("SELECT 1 FROM igesp_auditoria WHERE acao='notificacao_enviada'");
  assert.equal(auditoria.rows.length, 2);

  // Outlook Web do IGESP: um lote por conferência, um e-mail por destinatário, cada um com o próprio resultado.
  const lotes = [];
  definirEnvioOutlookParaTeste(async mensagens => {
    lotes.push(mensagens);
    for (const { html, trechos } of mensagens) {
      assert.match(html, /Conferência concluída/);
      assert.equal(trechos.length, 3);
      for (const trecho of trechos) assert.ok(html.includes(trecho), trecho);
    }
    return mensagens.map(({ destino }) => destino.startsWith('leitor') ? 'Envio sem confirmação do Outlook.' : 'Outlook confirmou o envio.');
  });
  process.env.IGESP_EMAIL_MODO = 'outlook-web';
  t.after(() => definirEnvioOutlookParaTeste(null));
  const outlook = esperar(await chamar('/conferencias/' + id + '/notificar', gestor, 'POST', { pedido: randomUUID() }), 200);
  assert.equal(outlook.modo, 'outlook-web');
  assert.deepEqual(outlook.resultado.map(r => [r.email, r.ok]), [['gestor@example.test', true], ['leitor@example.test', false]]);
  assert.equal(lotes.length, 1);
  assert.deepEqual(lotes[0].map(m => m.destino), ['gestor@example.test', 'leitor@example.test']);
  for (const { texto } of lotes[0]) assert.doesNotMatch(texto, /^\s*- /m);
  assert.equal((await emls()).length, 4);

  // Envio pelo Outlook do próprio usuário: uma mensagem para o grupo, sem envio pelo servidor.
  const antes = esperar(await chamar('/conferencias/' + id + '/envios', leitor), 200).length;
  const pronta = esperar(await chamar('/conferencias/' + id + '/mensagem', leitor, 'POST', {}), 200);
  assert.deepEqual(pronta.destinatarios, ['gestor@example.test', 'leitor@example.test']);
  assert.match(pronta.assunto, /^IGESP · Conferência de/);
  assert.match(pronta.html, /Olá, <strong>equipe<\/strong>/);
  assert.doesNotMatch(pronta.html, /000\.000\.000-20/);
  const [manual] = esperar(await chamar('/conferencias/' + id + '/envios', leitor), 200);
  assert.equal(manual.modo, 'manual');
  assert.deepEqual(manual.resultado.map(r => [r.email, r.ok]), [['gestor@example.test', null], ['leitor@example.test', null]]);
  assert.match(manual.resultado[0].detalhe, /Leitor Teste/);
  esperar(await chamar('/conferencias/' + randomUUID() + '/mensagem', leitor, 'POST', {}), 404);
  assert.equal(lotes.length, 1);
  assert.equal((await emls()).length, 4);

  // Envio automático desligado: a conferência nova não gera registro de envio.
  process.env.IGESP_EMAIL_MODO = 'desligado';
  const outra = esperar(await chamar('/conferencias', leitor, 'POST', form), 201);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(esperar(await chamar('/conferencias/' + outra.id + '/envios', leitor), 200).length, 0);
  assert.equal(antes + 1, esperar(await chamar('/conferencias/' + id + '/envios', leitor), 200).length);
});

test('destino de teste só vale no ambiente local', () => {
  const antes = { ...process.env };
  try {
    Object.assign(process.env, { IGESP_EMAIL_TESTE: 'Teste@Example.test', NODE_ENV: 'production', SERVE_FRONTEND: 'true' });
    delete process.env.IGESP_EMAIL_MODO;
    assert.equal(destinoDeTeste(), null);
    assert.equal(modoEnvio(), 'desligado');
    process.env.NODE_ENV = 'development';
    assert.equal(destinoDeTeste(), 'teste@example.test');
    assert.equal(modoEnvio(), 'arquivo');
    process.env.IGESP_EMAIL_TESTE = 'invalido';
    assert.equal(destinoDeTeste(), null);
  } finally {
    for (const chave of ['IGESP_EMAIL_TESTE', 'NODE_ENV', 'SERVE_FRONTEND', 'IGESP_EMAIL_MODO']) {
      if (antes[chave] === undefined) delete process.env[chave]; else process.env[chave] = antes[chave];
    }
  }
});
