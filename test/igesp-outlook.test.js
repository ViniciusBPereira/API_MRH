import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { ENVIADO, enviarLoteOutlook, enviarNaPagina, problemaDeConfiguracao } from '../src/modules/igesp/outlook.js';

const executavel = process.env.TEST_OUTLOOK_CHROMIUM;
const conta = 'igesp@example.test', destino = 'vigilancia@example.test';
const mensagem = { destino, assunto: 'IGESP · Conferência concluída · 3 pendência(s)', texto: 'Conferência concluída',
  html: '<table><tr><td>Conferência concluída</td></tr><tr><td>3 pendências aguardando validação</td></tr></table>',
  trechos: ['Conferência concluída', '3 pendências aguardando validação'] };

test('lote do Outlook do IGESP exige configuração própria e respeita o pareamento', async t => {
  const antes = { ...process.env };
  const perfil = await mkdtemp(path.join(tmpdir(), 'igesp-outlook-'));
  t.after(async () => {
    for (const chave of ['IGESP_OUTLOOK_ACCOUNT', 'IGESP_OUTLOOK_PROFILE']) {
      if (antes[chave] === undefined) delete process.env[chave]; else process.env[chave] = antes[chave];
    }
    await rm(perfil, { recursive: true, force: true });
  });
  const abriu = t.mock.method(puppeteer, 'launch', async () => { throw new Error('não deveria abrir'); });
  delete process.env.IGESP_OUTLOOK_ACCOUNT;
  // As variáveis da NC não valem para o IGESP.
  process.env.NC_OUTLOOK_ACCOUNT = 'nc@example.test';
  assert.match(problemaDeConfiguracao(), /IGESP_OUTLOOK_ACCOUNT/);
  assert.deepEqual(await enviarLoteOutlook([mensagem, mensagem]), [problemaDeConfiguracao(), problemaDeConfiguracao()]);
  Object.assign(process.env, { IGESP_OUTLOOK_ACCOUNT: conta, IGESP_OUTLOOK_PROFILE: 'relativo' });
  assert.match(problemaDeConfiguracao(), /IGESP_OUTLOOK_PROFILE/);
  process.env.IGESP_OUTLOOK_PROFILE = perfil;
  assert.equal(problemaDeConfiguracao(), null);
  // Travas de um Chromium antigo são removidas antes de abrir o navegador.
  for (const nome of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) await writeFile(path.join(perfil, nome), 'antigo');
  assert.match((await enviarLoteOutlook([mensagem]))[0], /não abriu/);
  assert.equal(abriu.mock.callCount(), 1);
  assert.deepEqual((await readdir(perfil)).filter(nome => nome.startsWith('Singleton')), []);
  await mkdir(path.join(perfil, '.pareando'));
  assert.match((await enviarLoteOutlook([mensagem]))[0], /em pareamento/);
  assert.equal(abriu.mock.callCount(), 1);
  if (antes.NC_OUTLOOK_ACCOUNT === undefined) delete process.env.NC_OUTLOOK_ACCOUNT; else process.env.NC_OUTLOOK_ACCOUNT = antes.NC_OUTLOOK_ACCOUNT;
});

test('Chromium local confere remetente, destinatário e corpo colado antes de enviar', { skip: !executavel }, async () => {
  const browser = await puppeteer.launch({ headless: true, executablePath: executavel, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    let caixa = conta, para = `offline${destino} <${destino}>`, login = false;
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.host === 'login.microsoftonline.com') return request.respond({ status: 200, contentType: 'text/html', body: '<p>Entrar</p>' });
      if (url.origin !== 'https://outlook.office.com') return request.abort();
      if (login) return request.respond({ status: 302, headers: { Location: 'https://login.microsoftonline.com/' } });
      // Como o Outlook real: o assunto vem decodificado sem converter "+" em espaço; o envio fecha a composição sem aviso.
      const html = `<div id="janela"><button id="enviar" onclick="document.title='Clicou'; document.getElementById('janela').remove()">Enviar</button>
        <button aria-label="De: R1">De</button>
        <div><span title="D1">Contato</span><div contenteditable="true" aria-label="Para"></div></div>
        <input aria-label="Assunto" id="assunto">
        <div contenteditable="true" aria-label="Corpo da mensagem" id="corpo">Assinatura</div></div>
        <script>
          document.getElementById('assunto').value = decodeURIComponent(location.search.match(/subject=([^&]*)/)[1]);
          document.getElementById('corpo').addEventListener('paste', e => { e.preventDefault(); e.target.innerHTML = e.clipboardData.getData('text/html'); });
        </script>`.replace('R1', caixa).replace('D1', para);
      return request.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    });
    assert.equal(await enviarNaPagina(page, conta, mensagem), ENVIADO);
    assert.equal(await page.title(), 'Clicou');

    para = 'outro@example.test';
    await assert.rejects(enviarNaPagina(page, conta, mensagem), /confirmar destinatário/);
    assert.notEqual(await page.title(), 'Clicou');

    para = destino; caixa = 'nc@example.test';
    await assert.rejects(enviarNaPagina(page, conta, mensagem), /sairia de igesp@example\.test/);
    assert.notEqual(await page.title(), 'Clicou');

    caixa = conta;
    await assert.rejects(enviarNaPagina(page, conta, { ...mensagem, trechos: ['Trecho ausente'] }), /confirmar destinatário, conteúdo/);

    login = true;
    await assert.rejects(enviarNaPagina(page, conta, mensagem), /expirou ou pede login/);
  } finally { await browser.close(); }
});
