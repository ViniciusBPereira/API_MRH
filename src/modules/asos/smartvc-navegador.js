// Usa a sessão do SmartVC já aberta por uma pessoa neste navegador. Não digita usuário nem senha.
export const urlSmartVC='https://cliente.smartvc.com.br/';
const esperar=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const falha=(code,mensagem)=>Object.assign(Error(mensagem),{code});

// O navegador do servidor bloqueia downloads. O arquivo é lido na própria página, sem gravar em disco.
function capturarArquivos(){
  window.__asoArquivo=null;
  const criar=URL.createObjectURL.bind(URL);
  URL.createObjectURL=objeto=>{if(objeto instanceof Blob)window.__asoArquivo=objeto;return criar(objeto);};
  const local=a=>a instanceof HTMLAnchorElement&&a.href.startsWith('blob:');
  const clique=HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click=function(){if(!local(this))clique.call(this);};
  const disparar=EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent=function(e){return local(this)&&e.type==='click'?true:disparar.call(this,e);};
}

function logado(){
  return !document.querySelector('input[type=password]')&&[...document.querySelectorAll('a,button,li,span,div')]
    .some(e=>e.getBoundingClientRect().width>0&&(e.innerText||'').trim().toLowerCase()==='módulo');
}

function clicarTexto(texto){
  const alvo=texto.toLowerCase(),norm=s=>(s||'').replace(/\n/g,' ').trim().toLowerCase();
  const els=[...document.querySelectorAll('a,button,li,span,div,p,h1,h2,h3,h4,label')]
    .filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;});
  // O menu ASOs já está aberto: clicar de novo fecharia.
  if(alvo==='asos'&&els.some(e=>norm(e.innerText)==='vencidos'))return true;
  const iguais=els.filter(e=>norm(e.innerText)===alvo);
  const folhas=iguais.filter(e=>!iguais.some(o=>o!==e&&e.contains(o)));
  if(!folhas.length)return false;
  const lado=alvo==='saúde ocupacional'?-1:1;
  folhas.sort((a,b)=>lado*(a.getBoundingClientRect().left-b.getBoundingClientRect().left));
  folhas[0].scrollIntoView({block:'center'});
  folhas[0].click();
  return true;
}

async function clicar(page,texto,tentativas=30){
  for(let i=0;i<tentativas;i++){
    if(await page.evaluate(clicarTexto,texto)){await esperar(1500);return;}
    await esperar(1000);
  }
  throw falha('SMARTVC','Não encontrei na tela do SmartVC o item: '+texto+'.');
}

const vencidosVisivel=()=>[...document.querySelectorAll('a,button,li,span,div,p,label')]
  .some(e=>e.getBoundingClientRect().width>0&&(e.innerText||'').trim().toLowerCase()==='vencidos');

// O SmartVC redesenha o menu enquanto carrega e pode perder um clique. Se a tela não abrir, recarrega e tenta de novo.
export async function abrirAsos(page,{tentativas=3,tempo=10000}={}){
  for(let n=1;;n++){
    try{
      for(const item of ['Módulo','Saúde Ocupacional','ASOs'])await clicar(page,item,n<tentativas?12:30);
      await page.waitForFunction(vencidosVisivel,{timeout:tempo,polling:300});
      return;
    }catch(e){
      if(e.code!=='SMARTVC'&&e.name!=='TimeoutError')throw e;
      if(n>=tentativas)throw falha('SMARTVC','O menu de ASOs do SmartVC não abriu. Tente de novo em alguns minutos.');
    }
    await page.reload({waitUntil:'domcontentloaded',timeout:60000});
    await page.waitForFunction(logado,{timeout:45000,polling:500})
      .catch(()=>{throw falha('LOGIN_SMARTVC','A sessão do SmartVC expirou ou ainda não foi iniciada.');});
  }
}

// Executa a ação que carrega a lista e devolve o total de "50 de 1.759 de resultados".
async function carregarLista(page,acao){
  const resposta=page.waitForResponse(r=>r.url().includes('listarAsoVencido')&&r.request().method()==='GET',{timeout:120000});
  resposta.catch(()=>{});
  await acao();
  await resposta.catch(()=>{throw falha('SMARTVC','O SmartVC demorou mais de 2 minutos para carregar a lista.');});
  let anterior=0;
  for(let i=0;i<60;i++){
    await esperar(1500);
    const total=await page.evaluate(()=>Number(document.body.innerText.match(/de\s+([\d.]+)\s+de\s+resultados/)?.[1].replace(/\./g,'')||0));
    if(total&&total===anterior)return total;
    anterior=total;
  }
  throw falha('SMARTVC','A lista do SmartVC apareceu vazia.');
}

async function verTodos(page){
  await page.waitForSelector('#btnFilterLateral',{visible:true,timeout:20000}).then(b=>b.click());
  await esperar(1000);
  const opcao=await page.waitForFunction(()=>[...document.querySelectorAll('.p-sidebar *')]
    .find(e=>e.childElementCount===0&&e.getClientRects().length&&e.textContent.trim()==='Ver todos'),{timeout:20000,polling:500});
  await opcao.click();
  await esperar(500);
  await page.waitForSelector('.p-sidebar #btnBuscar',{visible:true,timeout:20000}).then(b=>b.click());
}

async function exportarLista(page){
  await page.evaluate(()=>{window.__asoArquivo=null;});
  await clicar(page,'Exportar');
  await page.waitForFunction(()=>window.__asoArquivo?.size>0,{timeout:120000,polling:500})
    .catch(()=>{throw falha('SMARTVC','O SmartVC não gerou a exportação em 2 minutos.');});
  const base64=await page.evaluate(()=>new Promise((resolve,reject)=>{
    const leitor=new FileReader();
    leitor.onload=()=>resolve(leitor.result.split(',')[1]);
    leitor.onerror=reject;
    leitor.readAsDataURL(window.__asoArquivo);
    window.__asoArquivo=null;
  }));
  if(!base64.startsWith('UEsDB'))throw falha('SMARTVC','A exportação do SmartVC não veio em Excel.');
  return base64;
}

// Recebe a sessão de um login feito por uma pessoa em outro computador. Se ela não servir, devolve a anterior.
export async function entrarComSessao(page,itens,{url=urlSmartVC,tempo=40000}={}){
  const trocar=novos=>page.evaluate(lista=>{
    const antes=Object.entries(localStorage).map(([name,value])=>({name,value}));
    localStorage.clear();
    for(const {name,value} of lista)localStorage.setItem(name,value);
    return antes;
  },novos);
  await page.setViewport({width:1600,height:900});
  await page.emulateFocusedPage(true);
  // Uma página do próprio site, sem executar o SmartVC, para ele não mexer na sessão durante a troca.
  await page.setJavaScriptEnabled(false);
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
  const anterior=await trocar(itens);
  await page.setJavaScriptEnabled(true);
  try{
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
    await page.waitForFunction(logado,{timeout:tempo,polling:500});
  }catch{
    await trocar(anterior).catch(()=>{});
    throw falha('LOGIN_SMARTVC','O SmartVC não aceitou este login.');
  }
}

// aoAvancar recebe a etapa iniciada: 0 entrar, 1 abrir a tela de ASOs, 2 vencidos, 3 a vencer.
export async function exportarSmartVC(page,aoAvancar=()=>{},url=urlSmartVC){
  aoAvancar(0);
  await page.setViewport({width:1600,height:900});
  // A aba pode ficar atrás da aba do Outlook. Sem isto, as animações do SmartVC param.
  await page.emulateFocusedPage(true);
  await page.evaluateOnNewDocument(capturarArquivos);
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});
  await page.waitForFunction(logado,{timeout:45000,polling:500})
    .catch(()=>{throw falha('LOGIN_SMARTVC','A sessão do SmartVC expirou ou ainda não foi iniciada.');});
  aoAvancar(1);
  await abrirAsos(page);
  aoAvancar(2);
  const recentes=await carregarLista(page,()=>clicar(page,'Vencidos'));
  // Sem "Ver todos", a tela de vencidos mostra só os últimos 3 meses.
  const todos=await carregarLista(page,()=>verTodos(page));
  if(todos<=recentes)throw falha('SMARTVC','O filtro "Ver todos" não funcionou e a lista viria incompleta. Tente de novo.');
  const vencidos={total:todos,base64:await exportarLista(page)};
  aoAvancar(3);
  const aVencer={total:await carregarLista(page,()=>clicar(page,'A vencer em 60 dias')),base64:await exportarLista(page)};
  return {vencidos,aVencer};
}
