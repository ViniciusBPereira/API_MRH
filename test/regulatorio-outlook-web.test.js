import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer';
import {conectarOutlook,enviarNoNavegador,estadoOutlook,fecharOutlook,verificarConexaoOutlook} from '../src/modules/regulatorio/outlook-web.js';

const executavel=process.env.TEST_OUTLOOK_CHROMIUM;
const remetente='regulatorio@example.test',destino='operacao@example.test';
const mensagem={remetente,destino,assunto:'Teste de auditoria',texto:'Olá,\nVeja a auditoria em https://example.test/#abc\n\nEquipe Regulatório'};

test('Outlook encerra a verificação automática após falha e reutiliza a aba no clique manual',{skip:process.platform!=='win32'},async t=>{
  const perfil=await mkdtemp(path.join(tmpdir(),'outlook-loop-'));
  const chaves=['NC_OUTLOOK_WEB','NC_OUTLOOK_PROFILE','NC_OUTLOOK_ACCOUNT'];
  const valores=chaves.map(chave=>process.env[chave]);
  const lancamentos=[];
  let abas=0,navegacoes=0,pronto;
  const desktopPronto=new Promise(resolve=>{pronto=resolve;});
  let desktop;
  t.mock.method(puppeteer,'launch',async({headless})=>{
    lancamentos.push(headless);
    let url='about:blank';
    const browser={
      connected:true,
      async pages(){return [pagina];},
      async close(){this.connected=false;},
      async newPage(){abas++;throw new Error('A conexão não deve abrir uma segunda aba');}
    };
    const pagina={
      isClosed:()=>!browser.connected,
      url:()=>url,
      async goto(endereco){
        if(headless){url='https://login.microsoftonline.com/';return;}
        url=endereco;navegacoes++;pronto();
      },
      async evaluate(){return false;},
      async waitForSelector(seletor){if(seletor.includes('contenteditable'))return {};throw new Error('Controle ausente');},
      async waitForFunction(){throw new Error('Campo De indisponível');},
      browser:()=>browser
    };
    if(!headless)desktop=browser;
    return browser;
  });
  try{
    process.env.NC_OUTLOOK_WEB='true';
    process.env.NC_OUTLOOK_PROFILE=perfil;
    process.env.NC_OUTLOOK_ACCOUNT=remetente;
    await conectarOutlook();
    await desktopPronto;
    assert.equal((await verificarConexaoOutlook()).estado,'acao_necessaria');
    assert.equal(navegacoes,2);
    for(let tentativa=0;tentativa<3;tentativa++)assert.equal((await verificarConexaoOutlook()).estado,'acao_necessaria');
    assert.equal(navegacoes,2);
    assert.equal((await verificarConexaoOutlook(true)).estado,'acao_necessaria');
    assert.equal(navegacoes,2);
    await desktop.close();
    assert.equal((await verificarConexaoOutlook(true)).estado,'fechado');
    assert.equal(estadoOutlook().estado,'fechado');
    assert.deepEqual(lancamentos,[true,false]);
    assert.equal(abas,0);
  }finally{
    await fecharOutlook();
    await rmdir(perfil);
    chaves.forEach((chave,i)=>{if(valores[i]===undefined)delete process.env[chave];else process.env[chave]=valores[i];});
  }
});

test('Chromium local confirma a composição antes de clicar uma única vez em enviar',{skip:!executavel},async()=>{
  const browser=await puppeteer.launch({headless:true,executablePath:executavel,args:['--no-sandbox']});
  try{
    const page=await browser.newPage();
    await page.setRequestInterception(true);
    let caixa=remetente,para=destino,confirmar=true,usarCampoDe=false,presenca='',fechar=false;
    page.on('request',request=>{
      const url=new URL(request.url());
      if(url.origin!=='https://outlook.office.com')return request.abort();
      const html=url.pathname.includes('compose')?
        `<div><button id="enviar" onclick="document.title='Clicou'; if(window.confirma) document.getElementById('retorno').innerText='Mensagem enviada'; if(window.fecha) document.querySelector('input[aria-label=Assunto]').remove()">Enviar</button>
        <button role="tab" onclick="document.getElementById('mostrar-de').hidden=false">Opções</button>
        <label id="mostrar-de" hidden><input type="checkbox" onchange="document.getElementById('de').hidden=!this.checked"> De</label>
        <div id="de" hidden><button aria-label="De: R1">De</button></div>
        <div><span title="P1D1 &lt;D1&gt;">Contato</span><div contenteditable="true" aria-label="Para"></div></div>
        <input aria-label="Assunto" value="A1">
        <div contenteditable="true" aria-label="Corpo da mensagem">Assinatura do teste</div>
        <span id="retorno" role="alert"></span></div>
        <script>window.confirma=C1;window.fecha=F1</script>
        <script>document.querySelector('[aria-label="Corpo da mensagem"]').addEventListener('paste',e=>{e.preventDefault();e.currentTarget.innerHTML=e.clipboardData.getData('text/html');})</script>`.replace('P1',presenca).replaceAll('D1',para).replace('A1',mensagem.assunto).replace('C1',String(confirmar)).replace('F1',String(fechar)).replace('R1',caixa):
        usarCampoDe?'<main>Caixa de entrada moderna</main>':
        `<button id="O365_MainLink_Me" onclick="document.getElementById('mectrl_currentAccount_secondary').hidden=false">Conta</button>
        <span hidden id="mectrl_currentAccount_secondary">C1</span>`.replace('C1',caixa);
      return request.respond({status:200,contentType:'text/html; charset=utf-8',body:html});
    });
    assert.equal(await enviarNoNavegador(page,mensagem),'Outlook confirmou o envio.');
    assert.equal(await page.title(),'Clicou');
    para='outro@example.test';
    await assert.rejects(enviarNoNavegador(page,mensagem),/confirmar destinatário/);
    assert.notEqual(await page.title(),'Clicou');
    para=destino;
    confirmar=false;
    assert.match(await enviarNoNavegador(page,mensagem),/sem confirmação/i);
    confirmar=true;usarCampoDe=true;
    assert.equal(await enviarNoNavegador(page,mensagem),'Outlook confirmou o envio.');
    caixa='outra-caixa@example.test';
    await assert.rejects(enviarNoNavegador(page,mensagem),/confirmar a caixa/);
    assert.notEqual(await page.title(),'Clicou');
    // Conteúdo formatado (IGESP): colado como HTML e conferido pelos trechos.
    caixa=remetente;usarCampoDe=false;
    const html='<table><tr><td><b>Conferência concluída</b></td></tr><tr><td>3 pendências aguardando validação</td></tr></table><p>Rodapé</p>';
    const formatada={...mensagem,html,trechos:['Conferência concluída','3 pendências aguardando validação','Rodapé']};
    assert.equal(await enviarNoNavegador(page,formatada),'Outlook confirmou o envio.');
    assert.equal(await page.title(),'Clicou');
    await assert.rejects(enviarNoNavegador(page,{...formatada,trechos:[...formatada.trechos,'Trecho ausente']}),/confirmar destinatário/);
    assert.notEqual(await page.title(),'Clicou');
    // Status de presença colado ao nome ("offlinefulano@... <fulano@...>") não conta como outro destinatário.
    presenca='offline';
    assert.equal(await enviarNoNavegador(page,mensagem),'Outlook confirmou o envio.');
    para='outro@example.test';
    await assert.rejects(enviarNoNavegador(page,mensagem),/confirmar destinatário/);
    para=destino;presenca='';
    // Outlook sem aviso reconhecível (pt-PT): a composição fecha ao enviar e isso confirma o envio.
    confirmar=false;fechar=true;
    assert.equal(await enviarNoNavegador(page,mensagem),'Outlook confirmou o envio.');
    confirmar=true;fechar=false;
  }finally{await browser.close();}
});
