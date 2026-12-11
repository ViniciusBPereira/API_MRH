// Confere, sem enviar nada, se a sessão do Outlook do IGESP está ativa e se o e-mail sairia da conta certa.
// Uso: node scripts/verificar-outlook-igesp.mjs   (com IGESP_OUTLOOK_ACCOUNT / IGESP_OUTLOOK_PROFILE / IGESP_OUTLOOK_CHROMIUM)
// Abre um novo e-mail vazio, confere o campo "De" e fecha o navegador sem enviar.
import puppeteer from 'puppeteer';
import { conferirRemetente, configuracaoOutlook, problemaDeConfiguracao } from '../src/modules/igesp/outlook.js';

const config = configuracaoOutlook();
const problema = problemaDeConfiguracao(config);
if (problema) { console.error(problema); process.exit(1); }
const browser = await puppeteer.launch({ headless: true, userDataDir: config.perfil, executablePath: config.chromium,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-first-run'] });
try {
  const page = await browser.newPage();
  await page.goto('https://outlook.office.com/mail/0/deeplink/compose', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('[contenteditable="true"]:is([aria-label^="Message body" i],[aria-label^="Corpo da mensagem" i])', { visible: true, timeout: 30000 }).catch(() => null);
  const host = new URL(page.url()).host;
  if (!['outlook.office.com', 'outlook.cloud.microsoft'].includes(host)) {
    console.error('Sessão expirada ou pedindo login (' + host + '). Refaça o pareamento.');
    process.exitCode = 2;
  } else {
    try {
      await conferirRemetente(page, config.conta);
      console.log('Sessão ativa: os e-mails do IGESP sairão de ' + config.conta + '.');
    } catch (e) {
      console.error('Sessão ativa, mas o remetente não confere: ' + e.message);
      process.exitCode = 3;
    }
  }
} finally { await browser.close(); }
