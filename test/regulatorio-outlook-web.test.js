import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer';
import {lerRemetente} from '../src/modules/regulatorio/remetente-outlook.js';
import {diagnosticarPara,verificarRemetenteNoEditor,abrirOutlook,verificarConta,conectarOutlook,enviarNoNavegador,estadoOutlook,fecharOutlook,verificarConexaoOutlook} from '../src/modules/regulatorio/outlook-web.js';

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
    let caixa=remetente,para=destino,confirmar=true,usarCampoDe=false;
    page.on('request',request=>{
      const url=new URL(request.url());
      if(url.origin!=='https://outlook.office.com')return request.abort();
      const html=url.pathname.includes('compose')?
        `<div><button id="enviar" onclick="document.title='Clicou'; if(window.confirma) document.getElementById('retorno').innerText='Mensagem enviada'">Enviar</button>
        <button role="tab" onclick="document.getElementById('mostrar-de').hidden=false">Opções</button>
        <label id="mostrar-de" hidden><input type="checkbox" onchange="document.getElementById('de').hidden=!this.checked"> De</label>
        <div id="de" hidden><button aria-label="De: R1">De</button></div>
        <div><span title="D1">Contato</span><div contenteditable="true" aria-label="Para"></div></div>
        <input aria-label="Assunto" value="A1">
        <div contenteditable="true" aria-label="Corpo da mensagem">Assinatura do teste</div>
        <input type="file" hidden onchange="document.querySelector('#arquivo').textContent=this.files[0].name">
          <span id="arquivo"></span><span id="retorno" role="alert"></span></div>
        <script>window.confirma=C1</script>`.replace('D1',para).replace('A1',decodeURIComponent(url.search.split('&subject=')[1])).replace('C1',String(confirmar)).replace('R1',caixa):
        usarCampoDe?'<main>Caixa de entrada moderna</main>':
        `<button id="O365_MainLink_Me" onclick="document.getElementById('mectrl_currentAccount_secondary').hidden=false">Conta</button>
        <span hidden id="mectrl_currentAccount_secondary">C1</span>`.replace('C1',caixa);
      return request.respond({status:200,contentType:'text/html; charset=utf-8',body:html});
    });
    const diagnostico=await diagnosticarPara(page,remetente);
    assert.equal(diagnostico.at(-1).esperado,false);
    assert.equal(diagnostico.at(-1).distintos,1);
    assert.equal(new URL(page.url()).searchParams.get('to'),remetente);
    assert.notEqual(await page.title(),'Clicou');
    assert.equal(await page.$eval('[aria-label="Corpo da mensagem"]',el=>el.innerText),'Assinatura do teste');
    assert.doesNotMatch(JSON.stringify(diagnostico),/@|example|Contato|Assinatura/);
    assert.equal(await enviarNoNavegador(page,mensagem),'Outlook confirmou o envio.');
    assert.equal(await page.title(),'Clicou');
    const pdf={nome:'SSMA-4-123456789abc.pdf',base64:Buffer.from('%PDF-1.4').toString('base64')};
    assert.equal(await enviarNoNavegador(page,{...mensagem,texto:'Olá, gerente.\n\nComunicação do SSMA.',pdf}),'Outlook confirmou o envio.');
    assert.equal(await page.$eval('#arquivo',el=>el.innerText),pdf.nome);
    await assert.rejects(enviarNoNavegador(page,{...mensagem,pdf:{...pdf,base64:'x'}}),{code:'ANEXO_SSMA'});
    assert.notEqual(await page.title(),'Clicou');
    para='offline'+remetente+' &lt;'+remetente+'&gt;';
    assert.equal(await enviarNoNavegador(page,{...mensagem,destino:remetente,assunto:'Teste MRH'}),'Outlook confirmou o envio.');
    para='outro@example.test &lt;'+remetente+'&gt;';
    await assert.rejects(enviarNoNavegador(page,{...mensagem,destino:remetente}),/confirmar destinatário/);
    assert.notEqual(await page.title(),'Clicou');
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
  }finally{await browser.close();}
});

test('aguarda a autenticação silenciosa antes de conferir a caixa sem enviar mensagens',{skip:!executavel},async()=>{
  const browser=await puppeteer.launch({headless:true,executablePath:executavel,args:['--no-sandbox']});
  try{
    const page=await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request',request=>{
      const url=new URL(request.url());
      let body;
      if(url.origin==='https://login.microsoftonline.com'){
        body='<script>setTimeout(()=>location.replace("https://outlook.cloud.microsoft/mail/0/"),400)</script>';
      }else if(url.origin==='https://outlook.cloud.microsoft'){
        body='<span id="mectrl_currentAccount_secondary">'+remetente+'</span>';
      }else return request.abort();
      return request.respond({status:200,contentType:'text/html',body});
    });
    await abrirOutlook(page,'https://login.microsoftonline.com/');
    await verificarConta(page,remetente);
    assert.equal(page.url(),'https://outlook.cloud.microsoft/mail/0/');
  }finally{await browser.close();}
});

test('exige novo login se a Microsoft mantiver a tela de autenticação',async()=>{
  const pagina={
    goto:async()=>{},
    url:()=> 'https://login.microsoftonline.com/',
    waitForFunction:async()=>{throw Object.assign(new Error(),{name:'TimeoutError'});}
  };
  await assert.rejects(abrirOutlook(pagina,'https://outlook.office.com/'),{code:'LOGIN_MICROSOFT'});
});

test('remetente no cabeçalho, fora do bloco de assunto e separado do contato Para',{skip:!executavel},async()=>{
  const browser=await puppeteer.launch({headless:true,executablePath:executavel,args:['--no-sandbox']});
  try{
    const page=await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request',req=>req.respond({status:200,contentType:'text/html',body:'<div></div>'}));
    await page.goto('https://outlook.cloud.microsoft/mail/0/');
    await page.setContent('<button id="O365_MainLink_Me" aria-label="Minha conta (regulatorio@example.test)">Conta</button>');
    await verificarConta(page,remetente);
    const montar=de=>page.setContent('<section><header>'+de+
      '<div><button aria-label="Para">Para</button><span title="regulatorio@example.test">Eu</span><input aria-label="Para"></div></header>'+
      '<main><input aria-label="Assunto"><div contenteditable="true" aria-label="Corpo da mensagem">De: regulatorio@example.test</div></main></section>');
    await montar('<div><button>De</button><span data-smtp-address="regulatorio@example.test">Regulatório</span></div>');
    await verificarRemetenteNoEditor(page,remetente);
    await montar('<div><button>De</button><span data-email="outra@example.test">Outra</span></div>');
    await assert.rejects(verificarRemetenteNoEditor(page,remetente,{contaConfirmada:true}),{code:'REMETENTE_DIVERGENTE'});
    await montar('<button>De</button>');
    assert.deepEqual(await page.evaluate(lerRemetente,'[contenteditable]','input[aria-label="Assunto"]'),[]);
  }finally{await browser.close();}
});
