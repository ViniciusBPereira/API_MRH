import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import jwt from 'jsonwebtoken';
import { setupDatabase } from './database.js';
import { comparar, cpfNormalizado } from '../src/modules/igesp/comparar.js';

const filtros = { empresas: ['54'], filiais: ['2V', 'Z0'], cargo: 'VIGIL', dias: 30 };
const portal = [
  ['CPF', 'Empresa', 'Filial', 'Cargo', 'Nome', 'Situação', 'Data Admissão'],
  ['000.000.000-10', '54', '2V', 'Vigilante', 'Bruno', 'Normal', '2026-11-20'],
  ['000.000.000-20', '54', 'Z0', 'Vigilante', 'Ana', 'Normal', '01/12/2026'],
  ['000.000.000-30', '054', 'Z0', 'Vigilante', 'Luz', 'Normal', '10/12/2026'],
  ['000.000.000-40', '43', 'Z0', 'Vigilante', 'Ignorado', '', ''],
];
const gesp = [
  ['CPF', 'Nome', 'Situação'],
  ['000.000.000-10', 'Bruno', 'Afastado'],
  ['000.000.000-50', 'Carlos', 'Ativo'],
];

test('padroniza CPF e preserva as regras de classificação e de exceções', () => {
  for (const cpf of ['123.456.789-01', '12345678901.0', '1.2345678901E+10']) {
    assert.equal(cpfNormalizado(cpf), '123.456.789-01');
  }
  const resultado = comparar({ portal, gesp, filtros, hoje: '2026-12-09',
    excecoes: { suspensao: [{ CPF: '000.000.000-30' }], fora_gesp: [], manter_gesp: [] },
    demitidos: [['CPF', 'Data Demissão'], ['000.000.000-50', '23/11/2026']],
  });
  assert.deepEqual(resultado.resumo, { portal: 3, gesp: 2, portal_sem_gesp: 1, gesp_sem_portal: 1, situacao: 1 });
  assert.equal(resultado.abas.portal_sem_gesp[0]['Classificação'], 'Recém-admitido');
  assert.equal(resultado.abas.gesp_sem_portal[0]['Classificação'], 'Demitido → excluir');
  assert.equal(resultado.abas.situacao[0].Nome, 'Bruno');
  assert.throws(() => comparar({ portal, gesp: portal, filtros }), /parece ser do Portal/);
});

test('workflow com login da plataforma, termo, comparação, aprovação e auditoria', async t => {
  process.env.JWT_SECRET = 'igesp-secret-only-for-integration-testing';
  const db = await setupDatabase();
  t.after(() => db.close());
  await db.exec(await readFile(new URL('../migrations/018-reg-igesp.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../migrations/019-igesp-notificacoes.sql', import.meta.url), 'utf8'));
  const { default: app } = await import('../src/app.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/regulatorio/igesp';
  async function usuario(nome, features) {
    const id = randomUUID(), sessao = randomUUID();
    await db.query('INSERT INTO platform_users(id,nome,email,senha_hash,ativo,permissions) VALUES($1,$2,$3,$4,true,$5)',
      [id, nome, id + '@example.test', 'teste', { regulatorio: features }]);
    await db.query("INSERT INTO platform_sessions(id,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [sessao, id]);
    const token = jwt.sign({}, process.env.JWT_SECRET, { subject: id, jwtid: sessao, issuer: 'qualidade-platform', audience: 'qualidade-web' });
    return { nome, token };
  }
  async function chamar(path, usuario, method = 'GET', dados) {
    const headers = usuario ? { Authorization: 'Bearer ' + usuario.token } : {};
    if (dados && !(dados instanceof FormData)) headers['Content-Type'] = 'application/json';
    const response = await fetch(url + path, { method, headers, body: headers['Content-Type'] ? JSON.stringify(dados) : dados });
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  }
  function esperar(response, status) {
    assert.equal(response.status, status, JSON.stringify(response.data));
    return response.data;
  }
  async function aceitar(ator) {
    const termo = esperar(await chamar('/termo', ator), 200);
    assert.equal(termo.aceito, false);
    esperar(await chamar('/termo', ator, 'POST', { ...termo, assinatura: 'Terceiro' }), 400);
    esperar(await chamar('/termo', ator, 'POST', { ...termo, assinatura: ator.nome }), 204);
  }
  const editor = await usuario('Editor Teste', ['view', 'gesp', 'gesp_aprovar']);
  const gestor = await usuario('Gestor Teste', ['view', 'gesp', 'gesp_aprovar', 'gesp_gerenciar']);
  const nc = await usuario('Equipe NC', ['view', 'tratar']);
  esperar(await chamar('/termo'), 401);
  esperar(await chamar('/termo', nc), 403);
  esperar(await chamar('/conferencias', editor), 403);
  await aceitar(editor);
  await aceitar(gestor);
  esperar(await chamar('/excecoes/suspensao', editor, 'POST', { cpf: '000.000.000-30' }), 403);
  esperar(await chamar('/excecoes/suspensao', gestor, 'POST', { cpf: '000.000.000-30' }), 201);
  // Remoção em lote: só quem gerencia; remove apenas os CPFs informados.
  esperar(await chamar('/excecoes/fora_gesp', gestor, 'POST', { cpf: '000.000.000-91' }), 201);
  esperar(await chamar('/excecoes/fora_gesp', gestor, 'POST', { cpf: '000.000.000-92' }), 201);
  esperar(await chamar('/excecoes/fora_gesp/remover', editor, 'POST', { cpfs: ['000.000.000-91'] }), 403);
  esperar(await chamar('/excecoes/fora_gesp/remover', gestor, 'POST', { cpfs: [] }), 400);
  assert.equal(esperar(await chamar('/excecoes/fora_gesp/remover', gestor, 'POST', { cpfs: ['000.000.000-91', '000.000.000-92', '000.000.000-30'] }), 200).quantidade, 2);
  assert.deepEqual(esperar(await chamar('/excecoes/fora_gesp', gestor), 200), []);
  assert.equal(esperar(await chamar('/excecoes/suspensao', gestor), 200).length, 1);

  const form = new FormData();
  for (const [chave, valor] of Object.entries({ empresas: '54', filiais: '2V,Z0', cargo: 'VIGIL', dias: '30' })) form.set(chave, valor);
  for (const [chave, valor] of Object.entries({ portal, gesp, demitidos: [['CPF', 'Data Demissão'], ['000.000.000-50', '23/11/2026']] })) {
    form.set(chave, new Blob([JSON.stringify(valor)]), chave + '.csv');
  }
  const { id } = esperar(await chamar('/conferencias', editor, 'POST', form), 201);
  const urlConferencia = '/conferencias/' + id;
  const { casos } = esperar(await chamar(urlConferencia + '/casos', editor), 200);
  assert.equal(casos.length, 3);
  const caso = casos.find(item => item.tipo === 'portal_sem_gesp');
  const caminho = '/casos/' + caso.tipo + '/' + caso.cpf;
  esperar(await chamar(caminho, editor, 'PATCH', { status: 'Resolvido', observacao: 'Validado', revisao: 0 }), 204);
  assert.equal(esperar(await chamar('/aprovacoes', gestor), 200)[0].proposto, 'Resolvido');
  esperar(await chamar(caminho + '/decisao', editor, 'PATCH', { aprovar: true, revisao: 1 }), 403);
  esperar(await chamar(caminho + '/decisao', gestor, 'PATCH', { aprovar: true, revisao: 0 }), 409);
  esperar(await chamar(caminho + '/decisao', gestor, 'PATCH', { aprovar: true, revisao: 1 }), 204);
  const confirmacao = esperar(await chamar(urlConferencia + '/casos?status=Resolvido', editor), 200).casos[0];
  assert.equal(confirmacao.aprovador, gestor.nome);
  assert.equal(confirmacao.validador, editor.nome);
  const situacao = casos.find(item => item.tipo === 'situacao');
  esperar(await chamar('/casos/' + situacao.tipo + '/' + situacao.cpf, editor, 'PATCH', { status: 'Não se aplica', revisao: 0 }), 204);
  esperar(await chamar('/aprovacoes/lote', editor, 'POST', { casos: [{ ...situacao, revisao: 1 }], aprovar: true }), 403);
  const lote = esperar(await chamar('/aprovacoes/lote', gestor, 'POST', { casos: [{ ...situacao, revisao: 1 }], aprovar: true }), 200);
  assert.equal(lote.quantidade, 1);
  assert.deepEqual(esperar(await chamar(urlConferencia + '/indicadores', editor), 200), {
    'Não se aplica': 1, Pendente: 1, Resolvido: 1,
  });
  await assert.rejects(db.query('DELETE FROM igesp_auditoria'), /só aceita novos registros/);
  const planilha = esperar(await chamar(urlConferencia + '/export', gestor), 200);
  assert.equal(planilha.portal.length, 3);
  esperar(await chamar(urlConferencia, editor, 'DELETE'), 403);
  esperar(await chamar(urlConferencia, gestor, 'DELETE'), 204);
  esperar(await chamar(urlConferencia + '/export', gestor), 404);
  const auditoria = esperar(await chamar('/auditoria', gestor), 200);
  for (const acao of ['termo_aceito', 'excecao_salva', 'conferencia_criada', 'validacao', 'aprovacao', 'conferencia_exportada', 'conferencia_arquivada']) {
    assert.ok(auditoria.some(registro => registro.acao === acao), acao);
  }
});
