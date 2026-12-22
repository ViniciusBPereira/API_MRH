// Perfil temporário, sem acessar contas ou o volume /perfil.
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
  await nova.close();
  console.log('Chromium OK: aba inicial e nova aba acessíveis pelo Puppeteer.');
}finally{await browser.close();}
