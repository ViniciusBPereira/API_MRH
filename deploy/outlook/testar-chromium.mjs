// Perfil temporário, sem acessar contas ou o volume /perfil.
import {conferirComposicao} from './regulatorio/composicao-outlook.js';
import puppeteer from 'puppeteer';
const browser=await puppeteer.launch({
  executablePath:process.env.MRH_TEST_CHROMIUM||'/usr/bin/chromium',
  headless:process.argv.includes('--headless'),defaultViewport:null,pipe:true,
  timeout:20000,protocolTimeout:15000,
  args:['--no-sandbox','--disable-dev-shm-usage','--no-first-run','--password-store=basic']
});
try{
  const [aba]=await browser.pages();
  if(!aba||await aba.evaluate(()=>document.URL)!=='about:blank')throw Error('Falha de acesso à aba inicial');
  const nova=await browser.newPage();
  // Exercita a leitura de presença e a rejeição de outro endereço sem clicar.
  for(const prefixo of ['Away','outro']){
    await nova.setContent('<section><div><div contenteditable="true" aria-label="Para"><span aria-label="'+prefixo+'eu@example.test &lt;eu@example.test&gt;">eu@example.test</span></div></div><input id="assunto" value="Teste"><div id="corpo">Teste</div><button>Enviar</button></section>');
    const botao=await nova.evaluateHandle(conferirComposicao,{assuntoCampo:'#assunto',corpoCampo:'#corpo',destino:'eu@example.test',assunto:'Teste',texto:'Teste'});
    if(Boolean(botao.asElement())!==(prefixo==='Away'))throw Error('Falha na validação do destinatário');
    await botao.dispose();
  }
  await nova.close();
  console.log('Chromium OK: aba inicial e nova aba acessíveis pelo Puppeteer.');
}finally{await browser.close();}
