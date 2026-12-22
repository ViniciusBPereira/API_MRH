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
    const montar=(prefixo,sep=' ')=>
      '<span aria-label="'+prefixo+'eu@example.test'+sep+'&lt;eu@example.test&gt;"><b>eu@example.test</b></span>';
    assert.equal(await verificar(montar('Away')),'ok');
    const amostra=await page.evaluate(conferirComposicao,{...dados,diagnostico:true});
    assert.equal(amostra.distintos,1);
    assert.equal(amostra.rotulos[0].decorativo,true);
    assert.doesNotMatch(JSON.stringify(amostra),/@|example|Away/i);
    assert.match(await verificar(montar('outra')),/endereços distintos/);
    assert.match(await verificar(montar('Away',', ')),/endereços distintos/);
    assert.match(await verificar(montar('Away')+'<span data-email="awayeu@example.test"></span>'),/endereços distintos/);
    assert.match(await verificar('<span aria-label="OffLineeu@example.test &lt;eu@example.test&gt;">Contato</span>'),/endereços distintos/);
    const interno=async(resto='')=>{
      await page.setContent('<section><div><div contenteditable="true" aria-label="Para"><span contenteditable="false" aria-label="Offlineeu@example.test &lt;eu@example.test&gt;"><span>EU </span><span>eu@example.test</span></span>'+resto+'</div></div><input id="assunto" value="Teste MRH"><div id="corpo">eu@example.test</div><button>Enviar</button></section>');
      const h=await page.evaluateHandle(conferirComposicao,dados);
      try{return h.asElement()?'ok':await h.jsonValue();}finally{await h.dispose();}
    };
    assert.equal(await interno('&#8203;'),'ok');
    const info=await page.evaluate(conferirComposicao,{...dados,diagnostico:true});
    assert.equal(info.contatoInterno,true);
    assert.equal(info.entradaExata,false);
    assert.equal(info.pendente,false);
    assert.match(await interno('outra pessoa'),/pendente/);
    assert.match(await interno('<span contenteditable="false">Outro</span>'),/pendente/);
    assert.match(await interno('outra@example.test'),/distintos/);
    const eu='<span role="listitem"><b data-email-address="eu@example.test">Usuário</b></span>';
    assert.equal(await verificar(eu),'ok');
    const avatar='<span data-testid="PersonaAvatar" title="eu@example.test">EU</span>';
    assert.equal(await verificar(avatar+'<span data-email="eu@example.test">Eu</span>'),'ok');
    assert.equal(await verificar('<span data-testid="PersonaAvatar">EU</span>'+eu),'ok');
    assert.equal(await verificar('<span title="OfflineEu@example.test &lt;eu@example.test&gt;" data-email="eu@example.test">eu@example.test.</span>'),'ok');
    assert.match(await verificar(eu+'<span data-email="outro@example.test">Outro</span>'),/endereços distintos/);
    const relato=await page.evaluate(conferirComposicao,{...dados,diagnostico:true});
    assert.equal(relato.distintos,2);
    assert.equal(relato.esperado,true);
    assert.ok(relato.fontes.some(f=>f.origem==='data-email'&&f.tipo==='mesmo-dominio'));
    const bloqueio=await page.evaluate(conferirComposicao,{...dados,rastrear:true});
    assert.deepEqual(bloqueio.diagnostico,relato);
    assert.doesNotMatch(JSON.stringify(relato),/@|example|Usuário|Outro|Teste MRH/);
    assert.match(await verificar(eu+'<span role="option">Outro</span>'),/mais de um/);
    assert.match(await verificar(eu+'<span role="listitem" data-email="outro@example.test">Outra pessoa</span>'),/endereços distintos/);
    assert.match(await verificar('<span data-email="errado@example.test">eu@example.test</span>'),/endereços distintos/);
    assert.match(await verificar(''),/não visível/);
    assert.match(await verificar('<span data-email="outra@example.test">Usuário</span>'),/divergente/);
    assert.match(await verificar(eu+'<span role="listitem">Outra pessoa</span>'),/mais de um/);
    assert.equal(await verificar(eu,'<span data-email="copia@example.test">Outra pessoa</span>'),'cópias');
  }finally{await browser.close();}
});
