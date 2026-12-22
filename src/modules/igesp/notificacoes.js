import {compartilhada} from '../regulatorio/sessao-central.js';
import {enviarEmailOutlook} from '../regulatorio/outlook-web.js';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import pool from '../../config/db.js';
import { permit } from '../../platform/auth.js';
import { tipos } from './comparar.js';
import { ENVIADO, enviarLoteOutlook } from './outlook.js';

// O modo compartilhado usa a conta da plataforma e preserva os destinatários do GESP.

// Ao concluir uma conferência, envia a visão geral por e-mail a todos os usuários
// ativos com acesso ao GESP. Roda após a resposta da importação, sem agendador.

export const rotulos = { portal_sem_gesp: 'Incluir no GESP', gesp_sem_portal: 'Excluir ou verificar no GESP', situacao: 'Atualizar situação' };
const origens = { portal_sem_gesp: 'Portal sem GESP', gesp_sem_portal: 'GESP sem Portal', situacao: 'Situação divergente' };
// Cores por tipo: [destaque, fundo claro]
const cores = { portal_sem_gesp: ['#2866da', '#eaf1fd'], gesp_sem_portal: ['#b42318', '#fdecea'], situacao: ['#b54708', '#fff4e5'] };
const abertos = ['Pendente', 'Em análise'];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const amostraPorTipo = 10;
const aceito = 'Aceito pelo servidor de e-mail.';
const erro = (res, status, mensagem) => res.status(status).json({ mensagem });
const fuso = { timeZone: 'America/Sao_Paulo' };
const dataHora = valor => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', ...fuso }).format(new Date(valor));
const numero = valor => Number(valor || 0).toLocaleString('pt-BR');
const esc = valor => String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fonte = "font-family:'Segoe UI',Arial,sans-serif;";

// Usuários que enxergam a página do GESP: acesso ao Regulatório + funcionalidade "gesp".
const SQL_DESTINATARIOS = `SELECT nome,email FROM platform_users
  WHERE ativo AND permissions->'regulatorio' @> '["view","gesp"]'::jsonb AND email NOT LIKE '%.invalid'
  ORDER BY nome,email`;

const ambienteLocal = () => process.env.NODE_ENV === 'development' && process.env.SERVE_FRONTEND === 'true';

// arquivo: grava .eml + .html na pasta local (padrão no "npm run local"); smtp: usa IGESP_SMTP_*;
// outlook-web: navegador do Outlook pareado só para o GESP (IGESP_OUTLOOK_*), um e-mail por destinatário;
// desligado: não envia (padrão no servidor enquanto IGESP_EMAIL_MODO não for definido).
export function modoEnvio() {
  const modo = process.env.IGESP_EMAIL_MODO;
  if (['arquivo', 'smtp', 'outlook-web', 'desligado'].includes(modo)) return modo;
  return ambienteLocal() ? 'arquivo' : 'desligado';
}

// Endereço da plataforma usado no botão do e-mail: IGESP_LINK_BASE_URL ou a primeira origem de CORS_ORIGINS.
export function baseDoLink() {
  const base = process.env.IGESP_LINK_BASE_URL || (process.env.CORS_ORIGINS || '').split(',')[0].trim();
  try {
    const url = new URL(base);
    if (!url.username && !url.password && ['https:', 'http:'].includes(url.protocol)) return url.origin;
  } catch { /* sem link: o e-mail sai sem o botão */ }
  return null;
}

async function enviarSmtp(destino, { assunto, texto, html }) {
  const { IGESP_SMTP_HOST: host, IGESP_SMTP_FROM: from, IGESP_SMTP_USER: user, IGESP_SMTP_PASS: pass } = process.env;
  if (!host || !from) return 'Configure IGESP_SMTP_HOST e IGESP_SMTP_FROM.';
  const port = Number(process.env.IGESP_SMTP_PORT || 587);
  const transporte = nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465,
    auth: user ? { user, pass } : undefined, connectionTimeout: 10000, socketTimeout: 20000 });
  try {
    const entrega = await transporte.sendMail({ from, to: destino, subject: assunto, text: texto, html });
    return entrega.accepted.length ? aceito : 'O servidor de e-mail recusou o destinatário.';
  } catch (e) {
    if (e.code === 'EAUTH') return 'O SMTP recusou a autenticação. Confira IGESP_SMTP_USER e IGESP_SMTP_PASS.';
    if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS'].includes(e.code)) return 'Não foi possível conectar ao SMTP do GESP.';
    return 'Falha no envio por SMTP.';
  }
}

// Só no ambiente local: IGESP_EMAIL_TESTE substitui todos os destinatários por um único endereço de teste.
export function destinoDeTeste() {
  const email = (process.env.IGESP_EMAIL_TESTE || '').trim().toLowerCase();
  return ambienteLocal() && /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/.test(email) ? email : null;
}

async function listarDestinatarios() {
  const teste = destinoDeTeste();
  if (teste) return [{ nome: 'Teste local', email: teste }];
  return (await pool.query(SQL_DESTINATARIOS)).rows;
}


// O e-mail sai da plataforma: o CPF vai parcial.
export const mascararCpf = cpf => String(cpf).replace(/^\d{3}\.(\d{3}\.\d{3})-\d{2}$/, '***.$1-**');

function porTipo(casos) {
  return tipos.map(tipo => ({ tipo, casos: casos.filter(c => c.tipo === tipo) }));
}

function montarTexto({ nome, conferencia, casos, link, arquivos }) {
  const resumo = conferencia.resumo ?? {};
  const linhas = [
    `Olá${nome ? ', ' + nome : ''}.`, '',
    `Uma nova conferência do GESP foi concluída em ${dataHora(conferencia.criada_em)}, processada por ${conferencia.usuario}.`,
    `${numero(casos.length)} pendência(s) aguardam validação.`, '',
    `Vigilantes no Portal: ${numero(resumo.portal)} | Pessoas no GESP: ${numero(resumo.gesp)}`,
  ];
  for (const { tipo, casos: doTipo } of porTipo(casos)) {
    linhas.push('', `${rotulos[tipo].toUpperCase()} (${origens[tipo]}): ${numero(doTipo.length)} pendente(s)`);
    for (const caso of doTipo.slice(0, amostraPorTipo)) {
      // "›" em vez de "- ": o editor do Outlook Web converte "- " em lista e alteraria o texto conferido antes do envio.
      linhas.push(`  › ${caso.nome || 'Sem nome no arquivo'} · CPF ${mascararCpf(caso.cpf)} · ${caso.classificacao || '—'}`);
    }
    if (doTipo.length > amostraPorTipo) linhas.push(`  … e mais ${numero(doTipo.length - amostraPorTipo)} na plataforma.`);
  }
  linhas.push('', link ? `Abrir pendências no GESP: ${link}` : 'Acesse Regulatório › GESP › Pendências na plataforma.');
  if (arquivos) linhas.push('', `Arquivos da conferência: ${arquivos}`);
  linhas.push('', rodape);
  return linhas.join('\n');
}

function cartao(rotulo, valor, cor, fundo, legenda = '') {
  return `<td width="33%" valign="top" style="padding:6px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${fundo};border-left:4px solid ${cor};border-radius:6px;">
      <tr><td style="padding:12px 14px;${fonte}">
        <div style="font-size:12px;color:#485f79;">${esc(rotulo)}</div>
        <div style="font-size:24px;font-weight:700;color:${cor};line-height:1.3;">${esc(valor)}</div>
        ${legenda ? `<div style="font-size:12px;color:#485f79;">${esc(legenda)}</div>` : ''}
      </td></tr>
    </table>
  </td>`;
}

function secaoTipo(tipo, doTipo, link) {
  if (!doTipo.length) return '';
  const [cor, fundo] = cores[tipo];
  const linhas = doTipo.slice(0, amostraPorTipo).map((caso, i) => `<tr style="background:${i % 2 ? '#f8fafc' : '#ffffff'};">
      <td style="padding:8px 10px;border-bottom:1px solid #edf1f6;${fonte}font-size:13px;color:#1f2d3d;">${esc(caso.nome || 'Sem nome no arquivo')}</td>
      <td style="padding:8px 10px;border-bottom:1px solid #edf1f6;${fonte}font-size:13px;color:#485f79;white-space:nowrap;">${esc(mascararCpf(caso.cpf))}</td>
      <td style="padding:8px 10px;border-bottom:1px solid #edf1f6;${fonte}font-size:12px;color:#485f79;">${esc(caso.classificacao || '—')}</td>
    </tr>`).join('');
  const restante = doTipo.length - amostraPorTipo;
  return `<tr><td style="padding:18px 24px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e3e9f1;border-radius:6px;">
      <tr><td colspan="3" style="background:${fundo};padding:10px 12px;border-bottom:1px solid #e3e9f1;${fonte}">
        <span style="display:inline-block;background:${cor};color:#ffffff;font-size:12px;font-weight:700;padding:2px 8px;border-radius:10px;">${numero(doTipo.length)}</span>
        <strong style="font-size:14px;color:#1f2d3d;margin-left:6px;">${esc(rotulos[tipo])}</strong>
        <span style="font-size:12px;color:#485f79;"> · ${esc(origens[tipo])}</span>
      </td></tr>
      <tr style="background:#f3f5f8;">
        <th align="left" style="padding:6px 10px;${fonte}font-size:11px;color:#485f79;text-transform:uppercase;">Colaborador</th>
        <th align="left" style="padding:6px 10px;${fonte}font-size:11px;color:#485f79;text-transform:uppercase;">CPF</th>
        <th align="left" style="padding:6px 10px;${fonte}font-size:11px;color:#485f79;text-transform:uppercase;">Classificação</th>
      </tr>
      ${linhas}
      ${restante > 0 ? `<tr><td colspan="3" style="padding:8px 10px;${fonte}font-size:12px;color:#485f79;">
        + ${numero(restante)} pendência(s) deste tipo ${link ? `<a href="${esc(link)}" style="color:${cor};">na plataforma</a>` : 'na plataforma'}
      </td></tr>` : ''}
    </table>
  </td></tr>`;
}

const rodape = 'Mensagem automática da Plataforma de Qualidade. Não responda este e-mail.';
const textoDestaque = total => total ? `${numero(total)} pendência${total === 1 ? '' : 's'} aguardando validação`
  : 'Nenhuma pendência aberta nesta conferência';

function montarHtml({ nome, conferencia, casos, link, arquivos, assunto }) {
  const resumo = conferencia.resumo ?? {};
  const grupos = porTipo(casos);
  const total = casos.length;
  const destaque = total ? ['#b54708', '#fff4e5', textoDestaque(total)] : ['#17663d', '#ecf9f2', textoDestaque(total)];
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(assunto)}</title></head>
<body style="margin:0;padding:0;background:#f3f5f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f8;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border:1px solid #d8e2ef;border-radius:8px;">
  <!-- Cabeçalho claro com faixa escura: o Outlook Web descarta a cor do texto ao colar, então o texto precisa ser legível em preto. -->
  <tr><td style="background:#eef3fa;border-top:6px solid #172437;border-bottom:1px solid #d8e2ef;padding:18px 24px;border-radius:8px 8px 0 0;${fonte}">
    <div style="font-size:11px;letter-spacing:2px;color:#485f79;font-weight:700;">REGULATÓRIO · GESP</div>
    <div style="font-size:22px;color:#172437;font-weight:700;margin-top:4px;">Conferência concluída</div>
    <div style="font-size:13px;color:#485f79;margin-top:4px;">${esc(dataHora(conferencia.criada_em))} · processada por ${esc(conferencia.usuario)}</div>
  </td></tr>
  <tr><td style="padding:20px 24px 0;${fonte}font-size:15px;color:#1f2d3d;">Olá${nome ? ', <strong>' + esc(nome) + '</strong>' : ''}.<br>
    Uma nova conferência entre o Portal GPS e o GESP foi processada. Confira o resumo abaixo.</td></tr>
  <tr><td style="padding:16px 24px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${destaque[1]};border:1px solid ${destaque[0]};border-radius:6px;">
      <tr><td align="center" style="padding:14px;${fonte}font-size:18px;font-weight:700;color:${destaque[0]};">${esc(destaque[2])}</td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:12px 18px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      ${cartao('Vigilantes no Portal', numero(resumo.portal), '#1f2d3d', '#f3f5f8')}
      ${cartao('Pessoas no GESP', numero(resumo.gesp), '#1f2d3d', '#f3f5f8')}
      <td width="33%"></td>
    </tr><tr>
      ${grupos.map(({ tipo, casos: doTipo }) => cartao(rotulos[tipo], numero(doTipo.length), cores[tipo][0], cores[tipo][1], origens[tipo])).join('')}
    </tr></table>
  </td></tr>
  ${link ? `<tr><td align="center" style="padding:20px 24px 4px;">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#2866da;border-radius:6px;">
      <a href="${esc(link)}" style="display:inline-block;padding:12px 26px;${fonte}font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;">Abrir pendências no GESP</a>
    </td></tr></table>
  </td></tr>` : `<tr><td style="padding:16px 24px 0;${fonte}font-size:14px;color:#1f2d3d;">Acesse <strong>Regulatório › GESP › Pendências</strong> na plataforma.</td></tr>`}
  ${total ? `<tr><td style="padding:16px 24px 0;${fonte}font-size:13px;color:#485f79;">Exemplos de pendências (até ${amostraPorTipo} por tipo). A lista completa e o registro das tratativas ficam na plataforma.</td></tr>` : ''}
  ${grupos.map(({ tipo, casos: doTipo }) => secaoTipo(tipo, doTipo, link)).join('')}
  <tr><td style="padding:22px 24px;${fonte}font-size:12px;color:#7b8aa0;border-top:1px solid #edf1f6;">
    ${arquivos ? `Arquivos: ${esc(arquivos)}<br>` : ''}
    ${esc(rodape)}
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}

export function montarMensagem({ nome, conferencia, casos, link }) {
  const arquivos = Object.values(conferencia.arquivos ?? {}).join(', ');
  const data = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', ...fuso }).format(new Date(conferencia.criada_em));
  const assunto = `GESP · Conferência de ${data} concluída · ${casos.length} pendência(s) para validação`;
  const dados = { nome, conferencia, casos, link, arquivos, assunto };
  // Trechos que o envio pelo Outlook Web confere no corpo antes de clicar em Enviar (início, destaque e rodapé).
  const trechos = ['Conferência concluída', textoDestaque(casos.length), rodape];
  return { assunto, texto: montarTexto(dados), html: montarHtml(dados), trechos };
}

async function entregar(modo, destino, { assunto, texto, html }) {
  if (modo === 'desligado') return { ok: false, detalhe: 'Envio desligado (IGESP_EMAIL_MODO=desligado).' };
  if (modo === 'arquivo') {
    const pasta = path.resolve(process.env.IGESP_EMAIL_PASTA || 'emails-igesp');
    await mkdir(pasta, { recursive: true });
    const { message } = await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' })
      .sendMail({ from: process.env.IGESP_SMTP_FROM || 'igesp@local.test', to: destino, subject: assunto, text: texto, html });
    const nome = `${new Date().toISOString().replace(/[:.]/g, '-')}-${destino.replace(/[^a-z0-9@._-]/gi, '_')}`;
    await writeFile(path.join(pasta, nome + '.eml'), message);
    await writeFile(path.join(pasta, nome + '.html'), html);
    return { ok: true, detalhe: 'Teste local: salvo em ' + nome + '.eml (prévia no navegador: .html)' };
  }
  const detalhe = await enviarSmtp(destino, { assunto, texto, html });
  return { ok: detalhe === aceito, detalhe };
}

// Substituível nos testes; em produção é o envio pelo Outlook do próprio GESP (./outlook.js).
let enviarOutlook = enviarLoteOutlook;
export function definirEnvioOutlookParaTeste(funcao) { enviarOutlook = funcao ?? enviarLoteOutlook; }

// Monta as mensagens e entrega: no Outlook Web, todas na mesma sessão do navegador; nos demais modos, uma a uma.
async function entregarTodas(modo, destinatarios, dados) {
  const mensagens = [];
  for (const { nome, email } of destinatarios) {
    try { mensagens.push({ email, mensagem: montarMensagem({ nome, ...dados }) }); }
    catch { mensagens.push({ email, erro: 'Não foi possível gerar o e-mail.' }); }
  }
  if(modo==='compartilhado'){
    const resultados=[];
    for(const {email,mensagem,erro} of mensagens){
      const detalhe=erro||await enviarEmailOutlook(email,mensagem.assunto,mensagem.texto,mensagem);
      resultados.push({email,ok:detalhe===ENVIADO,detalhe});
    }
    return resultados;
  }
  if (modo === 'outlook-web') {
    const prontas = mensagens.filter(m => m.mensagem);
    const detalhes = prontas.length ? await enviarOutlook(prontas.map(({ email, mensagem }) => ({ destino: email, ...mensagem }))) : [];
    prontas.forEach((m, i) => { m.detalhe = detalhes[i] ?? 'Sem resposta do envio.'; });
    return mensagens.map(({ email, detalhe, erro: falha }) =>
      ({ email, ok: !falha && detalhe === ENVIADO, detalhe: falha ?? detalhe }));
  }
  const resultado = [];
  for (const { email, mensagem, erro: falha } of mensagens) {
    if (falha) { resultado.push({ email, ok: false, detalhe: falha }); continue; }
    try { resultado.push({ email, ...await entregar(modo, email, mensagem) }); }
    catch { resultado.push({ email, ok: false, detalhe: 'Falha ao entregar o e-mail.' }); }
  }
  return resultado;
}

async function carregarConferencia(conferenciaId) {
  const { rows: [conferencia] } = await pool.query(`SELECT c.id,c.criada_em,c.arquivos,c.resumo,u.nome AS usuario
    FROM igesp_conferencias c JOIN platform_users u ON u.id=c.usuario_id
    WHERE c.id=$1 AND c.arquivada_em IS NULL`, [conferenciaId]);
  return conferencia ?? null;
}

async function casosAbertos(conferenciaId) {
  const { rows } = await pool.query(`SELECT r.tipo,r.cpf,r.nome,r.classificacao,c.status
    FROM igesp_conferencia_casos r JOIN igesp_casos c USING(tipo,cpf)
    WHERE r.conferencia_id=$1 AND c.status=ANY($2) ORDER BY r.tipo,r.nome NULLS LAST,r.cpf`, [conferenciaId, abertos]);
  return rows;
}

function linkDaPlataforma() {
  const base = baseDoLink();
  return base ? base + '/regulatorio/igesp' : null;
}

// Envio pelo Outlook do próprio usuário: monta uma única mensagem para o grupo (destinatários em Cco).
// A plataforma não envia nem confirma o envio; registra apenas quem preparou a mensagem.
export async function prepararMensagem(conferenciaId, autor) {
  const conferencia = await carregarConferencia(conferenciaId);
  if (!conferencia) return null;
  const destinatarios = await listarDestinatarios();
  const casos = await casosAbertos(conferencia.id);
  const { assunto, texto, html } = montarMensagem({ nome: 'equipe', conferencia, casos, link: linkDaPlataforma() });
  const emails = destinatarios.map(d => d.email);
  if (!emails.length) return { assunto, texto, html, destinatarios: [] };
  const detalhe = `Mensagem preparada no Outlook de ${autor.nome}. Confirme o envio nos Itens Enviados de quem enviou.`;
  await pool.query('INSERT INTO igesp_envios(id,conferencia_id,usuario_id,modo,resultado) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), conferencia.id, autor.id, 'manual', JSON.stringify(emails.map(email => ({ email, ok: null, detalhe })))]);
  await pool.query('INSERT INTO igesp_auditoria (usuario_id,acao,alvo,dados) VALUES($1,$2,$3,$4)',
    [autor.id, 'notificacao_preparada', conferencia.id, { pendencias: casos.length, destinatarios: emails.length }]);
  return { assunto, texto, html, destinatarios: emails };
}

// Envia a visão geral da conferência. Retorna null se a conferência não existir ou se o pedido já foi registrado.
export async function notificarConferencia(conferenciaId, autor, pedido = randomUUID()) {
  const conferencia = await carregarConferencia(conferenciaId);
  if (!conferencia) return null;
  const modo = compartilhada()&&modoEnvio()!=='arquivo'?'compartilhado':modoEnvio();
  const registrado = await pool.query(`INSERT INTO igesp_envios(id,conferencia_id,usuario_id,modo)
    VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id`, [pedido, conferencia.id, autor.id, modo]);
  if (!registrado.rowCount) return null;
  const destinatarios = await listarDestinatarios();
  const casos = await casosAbertos(conferencia.id);
  const link = linkDaPlataforma();
  const resultado = await entregarTodas(modo, destinatarios, { conferencia, casos, link });
  if (!resultado.length) resultado.push({ email: '—', ok: false, detalhe: 'Nenhum usuário ativo com acesso ao GESP.' });
  await pool.query('UPDATE igesp_envios SET resultado=$2 WHERE id=$1', [pedido, JSON.stringify(resultado)]);
  await pool.query('INSERT INTO igesp_auditoria (usuario_id,acao,alvo,dados) VALUES($1,$2,$3,$4)',
    [autor.id, 'notificacao_enviada', conferencia.id, { modo, pendencias: casos.length, destinatarios: resultado.map(({ email, ok }) => ({ email, ok })) }]);
  return { modo, resultado };
}

// Disparo após a importação: a resposta ao usuário não espera os e-mails.
// Com o envio automático desligado, não registra nada: o envio fica com o botão do Outlook do usuário.
export function notificarEmSegundoPlano(conferenciaId, autor) {
  if (modoEnvio() === 'desligado') return;
  notificarConferencia(conferenciaId, autor).catch(e => console.error('[GESP] Notificação por e-mail:', e.code || e.name));
}

// Registrar depois do aceite do termo e do igesp.param('id') em routes.js.
export function notificacoes(router) {
  router.get('/destinatarios', async (_req, res) => {
    res.json({ central:compartilhada(), modo: modoEnvio(), teste: Boolean(destinoDeTeste()), destinatarios: await listarDestinatarios() });
  });

  router.get('/conferencias/:id/envios', async (req, res) => {
    const { rows } = await pool.query(`SELECT e.id,e.criado_em,e.modo,e.resultado,u.nome AS usuario
      FROM igesp_envios e JOIN platform_users u ON u.id=e.usuario_id
      WHERE e.conferencia_id=$1 ORDER BY e.criado_em DESC LIMIT 50`, [req.params.id]);
    res.json(rows);
  });

  // Mensagem pronta para o usuário enviar pelo próprio Outlook (qualquer pessoa com acesso ao GESP).
  router.post('/conferencias/:id/mensagem', async (req, res) => {
    const mensagem = await prepararMensagem(req.params.id, req.user);
    if (!mensagem) return erro(res, 404, 'Conferência não encontrada.');
    if (!mensagem.destinatarios.length) return erro(res, 409, 'Nenhum usuário ativo com acesso ao GESP para receber a visão geral.');
    res.json(mensagem);
  });

  // Reenvio pelo envio automático do servidor, para quando ele estiver ligado e falhar.
  router.post('/conferencias/:id/notificar', permit('regulatorio', 'gesp_gerenciar'), async (req, res) => {
    const pedido = req.body?.pedido;
    if (typeof pedido !== 'string' || !uuid.test(pedido)) return erro(res, 400, 'Pedido de envio inválido. Recarregue a página.');
    const envio = await notificarConferencia(req.params.id, req.user, pedido);
    if (!envio) return erro(res, 409, 'Conferência não encontrada ou envio já registrado. Confira o histórico.');
    res.json(envio);
  });
}
