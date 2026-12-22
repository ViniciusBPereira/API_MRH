import puppeteer from 'puppeteer';
import {filaSerial} from '../regulatorio/sessao-central.js';

const fila=filaSerial();
const escapar=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const data=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'';
const juntar=(...valores)=>valores.filter(Boolean).join(' · ');
const campo=(nome,valor)=>'<div class="campo"><b>'+escapar(nome)+'</b><div>'+escapar(valor||'Não informado')+'</div></div>';
const linha=(a,b)=>'<div class="linha">'+a+b+'</div>';
const titulo=(n,t)=>'<h2><span>'+n+'</span>'+t+'</h2>';
const medidas=t=>(t.aplicaveis||[]).map(m=>m+' — '+(t.concluidas?.includes(m)?'Concluída':'Pendente')).join('\n');
const cat=v=>v?data(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v)?v+'-03:00':v):'';

function tratativa(c){
  const t=c.tratamento||{};
  const eventos=(c.historico||[]).map(e=>'<article><h3>'+escapar(juntar(data(e.quando),e.acao,e.autor))+'</h3>'+
    campo('Situação',juntar(e.etapa,e.tipo,e.responsavel,e.saude))+
    (medidas(e)?campo('Medidas',medidas(e)):'')+(e.cat?campo('CAT',cat(e.cat)):'')+
    (e.nota?campo('Anotação',e.nota):'')+'</article>').join('');
  return '<section style="break-before:page">'+titulo('02','Tratativa do SSMA')+
    linha(campo('Etapa',c.etapa),campo('Responsável',t.responsavel||'A definir'))+
    linha(campo('Classificação',t.tipo||'A classificar'),campo('Situação atual',t.saude||c.dados.saude))+
    linha(campo('Classificado em',data(c.classificado)||'Aguardando classificação'),campo('Encerramento',data(c.encerrado)||'Em aberto'))+
    campo('Medidas e andamento',medidas(t)||'Nenhuma medida registrada')+
    campo('Emissão de CAT',cat(t.cat)||'Sem registro')+campo('Anotação da equipe',t.nota||'Sem anotação')+
    titulo('03','Histórico')+(eventos||'<p>Nenhuma atualização registrada até a emissão deste relatório.</p>')+
    (c.anexos?.length?campo('Documentos disponíveis no painel',c.anexos.map(a=>juntar(a.tipo,data(a.criado))).join('\n')):'')+'</section>';
}
export function conteudo(c,interno=false){
  const d=c.dados;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
  <style>
  *{box-sizing:border-box}body{margin:0;font:10pt/1.4 Arial,sans-serif;color:#17364a;overflow-wrap:anywhere;-webkit-print-color-adjust:exact}
  header{border-top:5px solid #09847c;padding:15px 18px;background:#ecf6f5;break-inside:avoid}
  header b{color:#08645e;font-size:9pt;letter-spacing:1px}h1{font-size:20pt;margin:5px 0;color:#102f49}
  h2,h3,b{break-after:avoid}h2{font-size:13pt;margin:17px 0 4px;padding:0 0 6px;border-bottom:2px solid #1c546b}
  h2 span{color:#087a73;margin-right:10px}h3{font-size:10pt;color:#09635d;margin:12px 0 0}
  .linha{display:grid;grid-template-columns:1fr 1fr;gap:18px;break-inside:avoid}
  .campo{min-width:0;border-bottom:1px solid #dae5ea;padding:6px 0;white-space:pre-wrap;orphans:3;widows:3}
  .campo b{display:block;color:#456073;font-size:8.5pt;margin-bottom:2px}
  .campo div{white-space:pre-wrap}p{font-size:9pt;color:#405b69}article{break-inside:avoid}
  </style></head><body>
  <header><b>SSMA &nbsp; / &nbsp; SEGURANÇA DO TRABALHO</b>
  <h1>${interno?'Ocorrência e tratativa':'Comunicação de ocorrência'} #${escapar(c.protocolo)}</h1>
  CR ${escapar(d.cr)} &nbsp; · &nbsp; ${escapar(d.cliente)}</header>
  ${titulo('01','Registro da liderança')}
  ${linha(campo('Ocorrência',data(c.ocorrido)),campo('Comunicação',data(c.criado)))}
  ${linha(campo('Colaborador',d.colaborador),campo('Matrícula',d.matricula))}
  ${linha(campo('Liderança',d.lider),campo('Telefone da liderança',d.telefone))}
  ${linha(campo('Gerente do contrato',d.gerente),campo('Início da jornada',d.inicio))}
  ${campo('Local, ponto de referência e cidade',juntar(d.local,d.ponto,d.cidade))}
  ${campo('Descrição do ocorrido',d.descricao)}
  ${linha(campo('Parte atingida',d.parte),campo('Lado',d.lado))}
  ${linha(campo('Atendimento',d.atendimento),campo('Situação inicial',d.saude))}
  ${campo('Observação',d.observacao)}
  ${linha(campo('Óbito informado',d.obito),campo('Testemunhas e contatos',d.testemunhas))}
  ${campo('Foto do local',c.foto?'Registrada no painel restrito':d.semFoto||'Sem foto enviada')}
  ${interno?tratativa(c):'<p>A equipe de SSMA recebeu esta comunicação e está cuidando da tratativa.</p>'}
  </body></html>`;
}

export function gerarPdf(caso,interno=false){
  return fila(async()=>{
    const browser=await puppeteer.launch({headless:true,pipe:true,timeout:20000,
      executablePath:process.env.SSMA_CHROMIUM||'/usr/bin/chromium',
      args:process.platform==='linux'?['--no-sandbox','--disable-dev-shm-usage']:[]});
    try{
      const page=await browser.newPage();
      await page.setJavaScriptEnabled(false);
      await page.setContent(conteudo(caso,interno),{timeout:15000});
      const rodape='<div style="font:9px Arial;color:#486071;width:100%;margin:0 16mm;border-top:1px solid #b9cdd4;padding-top:6px;display:flex;justify-content:space-between">'+
        '<span>CONFIDENCIAL · SSMA #'+escapar(caso.protocolo)+' · Emitido em '+data(new Date())+' (Brasília)</span>'+
        '<span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>';
      return Buffer.from(await page.pdf({format:'A4',printBackground:true,displayHeaderFooter:true,headerTemplate:'<span></span>',
        footerTemplate:rodape,margin:{top:'14mm',right:'16mm',bottom:'19mm',left:'16mm'}}));
    }finally{await browser.close().catch(()=>{});}
  });
}
