import puppeteer from 'puppeteer';
import {dia,erro} from './portal.js';

const origem='https://portal.gpssa.com.br';
let emCurso=false,proximo=0;

// Puppeteer serializa esta função inteira para executar dentro da aba autenticada.
export async function consultar({de,ate}){
  const campos='DS_ID RA_NOME RA_MAT DS_MAT RA_FILIAL DS_FILIAL DS_CR CTT_RES CTT_DESC01 CR RJ_DESC RA_ADMISSA DS_ULTIMO_DIA_TRABALHO_EFETIVO DS_ULT_DIA_TRAB TR_ULTIMO_DIA_TRAB DS_ID_PROCESSO_RESCISAO TR_DESCRICAO CTT_XNDIRE CTT_XNGERE D_E_L_E_T_'.split(' ');
  if(![de,ate].every(s=>/^\d{8}$/.test(s))||de>ate)throw Error('Período inválido.');
  const data=[],vistos=new Set();
  let total;
  for(let page=1;page<=100;page++){
    const url=new URL('/SRH_DDD/Rescisao/BuscarRescisoesEncerradas',location.origin);
    url.search=new URLSearchParams({_dc:Date.now(),CP:'',TPR:'',W:'',SD:'',SA:'',FD:'',FA:'',RS:'',Cpf:'',DataDe:de,DataAte:ate,FiltroCr:'',IdSrh:'',page});
    const res=await fetch(url,{credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'X-Requested-With':'XMLHttpRequest'},signal:AbortSignal.timeout(45000)});
    if(!res.ok)throw Error('Portal indisponível ou sem permissão. Verifique o acesso a Rescisões Encerradas.');
    const body=await res.json().catch(()=>null);
    if(!Array.isArray(body?.data)||body.success===false)throw Error('O Portal não retornou rescisões válidas. Entre no Portal novamente.');
    const informado=body.total??body.totalCount??body.Total??body.recordsTotal??body.totalRecords;
    if(informado!=null&&/^\d+$/.test(String(informado))){
      if(total!==undefined&&total!==Number(informado))throw Error('O total do Portal mudou durante a leitura. Consulte novamente.');
      total=Number(informado);
    }
    for(const r of body.data){
      const id=String(r.DS_ID);
      if(vistos.has(id))throw Error('O Portal repetiu uma MRH. Reduza o período para evitar dados incompletos.');
      vistos.add(id);
      data.push(Object.fromEntries(campos.map(k=>[k,r[k]])));
    }
    if(data.length>30000)throw Error('Mais de 30.000 registros. Reduza o período.');
    if(!body.data.length||data.length===total){
      if(total!==undefined&&data.length!==total)throw Error('O total não confere com os registros recebidos.');
      return {data};
    }
  }
  throw Error('Limite de páginas atingido. Selecione um período menor.');
}

export async function sincronizarPortal(periodo,launch=opts=>puppeteer.launch(opts)){
  const de=dia(periodo?.de),ate=dia(periodo?.ate);
  if(!de||!ate||de>ate)erro('Confira o período da sincronização.');
  const {RH_PORTAL_USUARIO:usuario,RH_PORTAL_SENHA:senha}=process.env;
  if(!usuario||!senha)erro('Configure RH_PORTAL_USUARIO e RH_PORTAL_SENHA no Backend ou use a extensão.',503);
  if(emCurso||Date.now()<proximo)erro('Aguarde um minuto antes de iniciar outra consulta ao Portal.',429);
  emCurso=true;
  proximo=Date.now()+60000;
  let browser,timer;
  let aviso='Não foi possível abrir o Portal GPS no servidor. Confira o Chromium e o acesso à rede.';
  try{
    browser=await launch({headless:true,executablePath:process.env.RH_CHROMIUM||'/usr/bin/chromium',
      args:['--no-sandbox','--disable-dev-shm-usage'],timeout:15000,
      env:{PATH:process.env.PATH,HOME:process.env.HOME||'/tmp',LANG:'pt_BR.UTF-8'}});
    timer=setTimeout(()=>browser.close().catch(()=>{}),120000);
    const page=await browser.newPage();
    await page.goto(origem+'/GPS/Login.aspx',{waitUntil:'domcontentloaded',timeout:25000});
    const login='#txtUsername-inputEl',pwd='#txtPassword-inputEl';
    await page.waitForSelector(login,{visible:true,timeout:15000});
    if(new URL(page.url()).origin!==origem)throw Error();
    aviso='O Portal não confirmou o login. Verifique as credenciais e possíveis etapas adicionais. Também é possível usar a extensão.';
    await page.type(login,usuario);
    if(new URL(page.url()).origin!==origem)throw Error();
    await page.type(pwd,senha);
    await page.click('#btnLogin');
    await page.waitForFunction(()=>location.origin==='https://portal.gpssa.com.br' &&
      !/\/Login\.aspx/i.test(location.pathname)&&!document.querySelector('#txtPassword-inputEl'),{timeout:30000});
    aviso='Não foi possível obter todas as páginas de Rescisões Encerradas. Confira a permissão da conta ou reduza o período.';
    const {data}=await page.evaluate(consultar,{de:de.replaceAll('-',''),ate:ate.replaceAll('-','')});
    return data;
  }catch{erro(aviso,502);}
  finally{
    clearTimeout(timer);
    if(browser)await browser.close().catch(()=>{});
    emCurso=false;
  }
}
