import { access, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

// Envio da visão geral do IGESP pelo Outlook Web, independente do envio da Tratativa NC:
// conta, perfil do navegador, variáveis (IGESP_OUTLOOK_*) e fila próprios. Nada aqui é usado pela NC.

const origem = 'https://outlook.office.com';
const hostsOutlook = ['outlook.office.com', 'outlook.cloud.microsoft'];
const tempo = 15000;
const tempoCaixa = 30000;
const assuntoCampo = 'input:is([aria-label="Subject" i],[aria-label="Assunto" i],[placeholder="Add a subject" i],[placeholder="Adicionar um assunto" i])';
const corpoCampo = '[contenteditable="true"]:is([aria-label^="Message body" i],[aria-label^="Corpo da mensagem" i])';
const paraCampo = '[contenteditable="true"]:is([aria-label="To" i],[aria-label="Para" i])';
export const ENVIADO = 'Outlook confirmou o envio.';

export function configuracaoOutlook() {
  return {
    conta: (process.env.IGESP_OUTLOOK_ACCOUNT || '').trim().toLowerCase(),
    perfil: process.env.IGESP_OUTLOOK_PROFILE || '',
    chromium: process.env.IGESP_OUTLOOK_CHROMIUM || '/usr/bin/chromium',
  };
}

export function problemaDeConfiguracao({ conta, perfil } = configuracaoOutlook()) {
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(conta)) return 'Configure IGESP_OUTLOOK_ACCOUNT com a conta remetente.';
  if (!perfil || !path.isAbsolute(perfil)) return 'Configure IGESP_OUTLOOK_PROFILE com um caminho absoluto.';
  return null;
}

class ErroSessao extends Error {}

function validarPagina(page) {
  const host = new URL(page.url()).host;
  if (!hostsOutlook.includes(host)) throw new ErroSessao('A sessão do Outlook do IGESP expirou ou pede login/MFA. Refaça o pareamento (scripts/OUTLOOK-IGESP.md).');
}

async function clicarRotulo(page, rotulos, alternancia = []) {
  const controle = await page.waitForFunction((nomes, nomesDeAlternancia) => {
    const normalizar = valor => String(valor ?? '').replace(/\s+/g, ' ').trim().replace(/:$/, '').toLowerCase();
    return [...document.querySelectorAll('button,[role="button"],[role="menuitem"],[role="menuitemcheckbox"],[role="checkbox"],input[type="checkbox"],label')].find(el => {
      if (!el.getClientRects().length) return false;
      const alvo = el instanceof HTMLLabelElement ? el.control : el;
      const alterna = alvo?.matches('[role="checkbox"],[role="menuitemcheckbox"],input[type="checkbox"],[aria-checked],[aria-pressed]');
      return [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title'), alvo?.getAttribute('aria-label')].map(normalizar)
        .some(nome => nomes.includes(nome) || (alterna && nomesDeAlternancia.includes(nome)));
    });
  }, { timeout: 2500 }, rotulos, alternancia).catch(() => null);
  const el = controle?.asElement();
  if (!el) return false;
  try {
    const marcado = await el.evaluate(alvo => {
      const c = alvo instanceof HTMLLabelElement ? alvo.control : alvo;
      return c?.checked === true || c?.getAttribute('aria-checked') === 'true' || c?.getAttribute('aria-pressed') === 'true';
    });
    if (!marcado) await el.click();
    return true;
  } finally { await controle.dispose(); }
}

// Confere no campo "De" do novo e-mail que a mensagem sairá da conta configurada.
export async function conferirRemetente(page, conta) {
  const conferir = (seletorCorpo, email) => {
    const corpo = [...document.querySelectorAll(seletorCorpo)].find(el => el.getClientRects().length);
    let area = corpo?.parentElement;
    while (area && !area.querySelector('input:is([aria-label="Subject" i],[aria-label="Assunto" i],[placeholder="Add a subject" i],[placeholder="Adicionar um assunto" i])')) area = area.parentElement;
    if (!area || area === document.body) return false;
    return [...area.querySelectorAll('button,input,[role="button"],[role="combobox"],[aria-label],[data-testid]')].some(el => {
      if (!el.getClientRects().length || corpo.contains(el)) return false;
      const rotulos = [el.getAttribute('aria-label'), el.getAttribute('title'), el.innerText, el.getAttribute('data-testid')];
      if (!rotulos.some(v => /^(de|from)(?:\s*:|\s*$)|^from[-_](field|label|address)$/i.test(v?.trim() || ''))) return false;
      const pai = el.parentElement;
      const linha = pai?.querySelector('input,[contenteditable="true"]') ? null : pai;
      const enderecos = [...rotulos, el.value, linha?.innerText,
        ...Array.from(linha?.querySelectorAll('[title],[aria-label]') || [], n => [n.getAttribute('aria-label'), n.getAttribute('title')].join(' '))]
        .flatMap(v => String(v || '').match(/[^\s<>():,;]+@[^\s<>():,;]+\.[^\s<>():,;]+/gi) || []).map(v => v.toLowerCase());
      return new Set(enderecos).size === 1 && enderecos.includes(email);
    });
  };
  if (await page.evaluate(conferir, corpoCampo, conta)) return;
  const mostrar = ['mostrar de', 'exibir de', 'mostrar campo de', 'exibir campo de', 'mostrar o campo de', 'exibir o campo de', 'show from'];
  if (!await clicarRotulo(page, mostrar, ['de', 'from'])
    && await clicarRotulo(page, ['opções', 'options', 'mais ações', 'more actions', 'mais opções', 'more options'])) {
    await clicarRotulo(page, mostrar, ['de', 'from']);
  }
  const ok = await page.waitForFunction(conferir, { timeout: 4000 }, corpoCampo, conta).catch(() => null);
  if (!ok) throw new ErroSessao('Não foi possível confirmar que o e-mail sairia de ' + conta + '. Confira a conta no pareamento do IGESP.');
  await ok.dispose();
}

// Abre o novo e-mail, cola o HTML, confere assunto/corpo/destinatário único e clica no único botão Enviar.
export async function enviarNaPagina(page, conta, { destino, assunto, texto, html, trechos }) {
  // %20 em vez de "+": o Outlook Web não converte "+" em espaço no assunto.
  const url = `${origem}/mail/0/deeplink/compose?to=${encodeURIComponent(destino)}&subject=${encodeURIComponent(assunto)}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: tempoCaixa });
  validarPagina(page);
  const editor = await page.waitForSelector(corpoCampo, { visible: true, timeout: tempoCaixa }).catch(() => null);
  validarPagina(page);
  if (!editor) throw new Error('O editor do Outlook não abriu.');
  await conferirRemetente(page, conta);
  await editor.focus();
  await page.keyboard.down('Control');
  await page.keyboard.press('A');
  await page.keyboard.up('Control');
  // Colagem do HTML (o editor do Outlook mantém tabelas, fundos e bordas).
  await page.evaluate(({ html, texto }) => {
    const dados = new DataTransfer();
    dados.setData('text/html', html);
    dados.setData('text/plain', texto);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dados, bubbles: true, cancelable: true }));
  }, { html, texto });
  await new Promise(resolve => setTimeout(resolve, 1500));

  const botao = await page.evaluateHandle(({ assuntoCampo, corpoCampo, paraCampo, destino, assunto, trechos }) => {
    const normalizar = t => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const assuntoEl = [...document.querySelectorAll(assuntoCampo)].find(el => el.value === assunto && el.getClientRects().length);
    const corpoEl = [...document.querySelectorAll(corpoCampo)].find(el => el.getClientRects().length);
    if (!assuntoEl || !corpoEl || !trechos.every(t => normalizar(corpoEl.innerText).includes(normalizar(t)))) return null;
    let formulario = assuntoEl.parentElement;
    while (formulario && !formulario.contains(corpoEl)) formulario = formulario.parentElement;
    const linha = formulario?.querySelector(paraCampo)?.parentElement;
    const expEmail = /[^\s<>(),;]+@[^\s<>(),;]+\.[^\s<>(),;]+/gi;
    // O Outlook cola o status de presença ao nome ("offlinefulano@... <fulano@...>"): vale o endereço entre < >.
    const enderecosDe = v => {
      const entre = [...String(v || '').matchAll(/<([^\s<>(),;]+@[^\s<>(),;]+\.[^\s<>(),;]+)>/g)].map(m => m[1]);
      return entre.length ? entre : (String(v || '').match(expEmail) || []);
    };
    const enderecos = new Set([linha?.innerText, ...Array.from(linha?.querySelectorAll('[aria-label],[title]') || [],
      el => [el.getAttribute('aria-label'), el.getAttribute('title')].join(' '))].flatMap(enderecosDe).map(normalizar));
    if (enderecos.size !== 1 || !enderecos.has(normalizar(destino))) return null;
    const copias = [...formulario.querySelectorAll('[contenteditable="true"]:is([aria-label="Cc" i],[aria-label="Bcc" i],[aria-label="Cco" i])')];
    if (copias.some(el => el.parentElement?.innerText?.trim() || el.parentElement?.querySelector('span._Entity'))) return null;
    for (let area = formulario; area && area !== document.body; area = area.parentElement) {
      const envios = [...area.querySelectorAll('button,[role="button"]')].filter(el =>
        /^(enviar|send)(?:(?:\s+|\s*\()(?:ctrl|alt)[^)]*\)?)?$/i.test((el.getAttribute('aria-label') || el.innerText || '').trim())
        && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && el.getClientRects().length);
      if (envios.length) return envios.length === 1 ? envios[0] : null;
    }
    return null;
  }, { assuntoCampo, corpoCampo, paraCampo, destino, assunto, trechos });
  const envio = botao.asElement();
  if (!envio) throw new Error('O Outlook não permitiu confirmar destinatário, conteúdo e botão Enviar.');
  validarPagina(page);
  try {
    await envio.click();
    // Confirma pelo aviso do Outlook ou pelo fechamento da composição com este assunto, ainda dentro do Outlook.
    await page.waitForFunction(({ assuntoCampo, assunto, hosts }) => {
      const aviso = [...document.querySelectorAll('[role="alert"], [role="status"], [aria-live]')]
        .some(el => /\b(message sent|mensagem enviada|mensagem foi enviada|email enviado|e-mail enviado)\b/i.test(el.innerText || ''));
      if (aviso) return true;
      const aberta = [...document.querySelectorAll(assuntoCampo)].some(el => el.value === assunto && el.getClientRects().length);
      return hosts.includes(location.host) && document.readyState === 'complete' && !aberta;
    }, { timeout: tempoCaixa, polling: 500 }, { assuntoCampo, assunto, hosts: hostsOutlook });
    return ENVIADO;
  } catch {
    return 'Envio sem confirmação do Outlook. Confira Itens Enviados antes de reenviar.';
  } finally { await botao.dispose().catch(() => {}); }
}

async function abrirNavegador({ perfil, chromium }) {
  const { default: puppeteer } = await import('puppeteer');
  return puppeteer.launch({
    headless: true, userDataDir: perfil, executablePath: chromium, defaultViewport: { width: 1280, height: 900 }, timeout: tempoCaixa,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-first-run', '--window-size=1280,900'],
  });
}

// Uma conferência por vez: os lotes entram em fila e usam o mesmo perfil, sem disputar o navegador.
let fila = Promise.resolve();

// Envia cada mensagem ({destino,assunto,texto,html,trechos}) e devolve um texto de resultado por mensagem.
export function enviarLoteOutlook(mensagens) {
  const vez = fila.then(() => enviarLote(mensagens));
  fila = vez.catch(() => {});
  return vez;
}

async function enviarLote(mensagens) {
  const config = configuracaoOutlook();
  const problema = problemaDeConfiguracao(config);
  if (problema) return mensagens.map(() => problema);
  await mkdir(config.perfil, { recursive: true, mode: 0o700 });
  if (await access(path.join(config.perfil, '.pareando')).then(() => true, () => false)) {
    return mensagens.map(() => 'O Outlook do IGESP está em pareamento. Feche o navegador do pareamento e reenvie.');
  }
  // Travas deixadas por um Chromium encerrado à força (ou por um contêiner antigo, após redeploy) fariam o
  // perfil parecer "em uso". Sem pareamento em andamento, só este módulo usa o perfil, e a fila garante um por vez.
  await Promise.all(['SingletonLock', 'SingletonSocket', 'SingletonCookie']
    .map(nome => rm(path.join(config.perfil, nome), { force: true }).catch(() => {})));
  let browser;
  try { browser = await abrirNavegador(config); }
  catch { return mensagens.map(() => 'O navegador do Outlook do IGESP não abriu. Confira IGESP_OUTLOOK_CHROMIUM e se o perfil está em uso.'); }
  const resultados = [];
  try {
    for (const mensagem of mensagens) {
      const page = await browser.newPage();
      try { resultados.push(await enviarNaPagina(page, config.conta, mensagem)); }
      catch (e) {
        resultados.push(e.message?.startsWith('O ') || e instanceof ErroSessao ? e.message : 'Falha no navegador antes de enviar.');
        // Sessão expirada ou conta errada: não adianta tentar os próximos.
        if (e instanceof ErroSessao) { while (resultados.length < mensagens.length) resultados.push(e.message); break; }
      } finally { await page.close().catch(() => {}); }
    }
  } finally { await browser.close().catch(() => {}); }
  return resultados;
}
