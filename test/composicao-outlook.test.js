import test from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import {conferirComposicao} from '../src/modules/regulatorio/composicao-outlook.js';

const executablePath=process.env.TEST_OUTLOOK_CHROMIUM;
test('Para em vários níveis, endereços ocultos, destinatário divergente e cópias',{skip:!executablePath},async()=>{
  const browser=await puppeteer.launch({executablePath,headless:true,args:['--no-sandbox']});
  try{
    const page=await browser.newPage();
    const dados={destino:'eu@example.test',assuntoCampo:'#assunto',corpoCampo:'#corpo',assunto:'Teste MRH',texto:'eu@example.test'};
    const verificar=async (chips,cc='')=>{
      await page.setContent(`<section><header><div><span id="label">Para:</span>${chips}
        <div><div><input aria-labelledby="label" role="combobox"></div></div></div>
        <div>${cc}<div contenteditable="true" aria-label="Cc"></div></div></header>
        <main><input id="assunto" value="Teste MRH"><div id="corpo">eu@example.test</div></main>
        <button>Enviar</button></section>`);
      const h=await page.evaluateHandle(conferirComposicao,dados);
      try{return h.asElement()?'ok':await h.jsonValue();}finally{await h.dispose();}
    };
    const eu='<span role="listitem"><b data-email-address="eu@example.test">Usuário</b></span>';
    assert.equal(await verificar(eu),'ok');
    assert.match(await verificar(''),/não visível/);
    assert.match(await verificar('<span data-email="outra@example.test">Usuário</span>'),/divergente/);
    assert.match(await verificar(eu+'<span role="listitem">Outra pessoa</span>'),/mais de um/);
    assert.equal(await verificar(eu,'<span data-email="copia@example.test">Outra pessoa</span>'),'cópias');
  }finally{await browser.close();}
});
