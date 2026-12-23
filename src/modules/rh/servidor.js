import {abrirContato} from './g360.js';
import puppeteer from 'puppeteer';
import {dia,erro,normalizar} from './portal.js';

const origem='https://portal.gpssa.com.br';
let emCurso=false,proximo=0;

const caminho='/SRH_DDD/Rescisao/BuscarRescisoesEncerradas';

// Executada na sessão autenticada do Chromium. Retorna somente campos da entrevista.
export async function lerPagina({de,ate,page,rota,conferir}){
  const campos='DS_ID RA_NOME RA_MAT DS_MAT RA_FILIAL DS_FILIAL DS_CR CTT_RES CTT_DESC01 CR RJ_DESC RA_ADMISSA DS_ULTIMO_DIA_TRABALHO_EFETIVO DS_ULT_DIA_TRAB TR_ULTIMO_DIA_TRAB DS_ID_PROCESSO_RESCISAO TR_DESCRICAO CTT_XNDIRE CTT_XNGERE D_E_L_E_T_'.split(' ');
  if(location.origin!=='https://portal.gpssa.com.br')return {falha:'sessao'};
  const url=new URL(rota,location.origin);
  url.search=new URLSearchParams({_dc:Date.now(),CP:'',TPR:'',W:'',SD:'',SA:'',FD:'',FA:'',RS:'',Cpf:'',DataDe:de,DataAte:ate,FiltroCr:'',IdSrh:'',page});
  try{
    const res=await fetch(url,{credentials:'same-origin',mode:'same-origin',cache:'no-store',
      headers:{'X-Requested-With':'XMLHttpRequest',Accept:'application/json, text/javascript, */*; q=0.01'},signal:AbortSignal.timeout(45000)});
    if(!res.ok)return {falha:'http',status:res.status};
    if(/\/login(?:\.aspx)?(?:[/?]|$)/i.test(res.url))return {falha:'sessao'};
    const texto=await res.text();
    if(/^\s*</.test(texto))return {falha: /txtPassword-inputEl/i.test(texto)?'sessao':'html'};
    let body;
    try{
      body=JSON.parse(texto);
      if(body?.d!=null)body=body.d;
      if(typeof body==='string')body=JSON.parse(body);
    }catch{return {falha:'json'};}
    if(body?.success===false)return {falha:'recusada'};
    const lista=body?.data??body?.Data;
    if(!Array.isArray(lista)||lista.some(r=>!r?.DS_ID))return {falha:'formato'};
    // O Portal pode preencher total com 0 e informar a contagem em outro campo.
    const contagens=[body.total,body.totalCount,body.Total,body.TotalCount,body.recordsTotal,body.totalRecords]
      .filter(v=>/^\d+$/.test(String(v))).map(Number);
    const total=contagens.find(n=>n>0)??contagens[0];
    return {total,
      data:lista.map(r=>{
        const linha=Object.fromEntries(campos.map(k=>[k,r[k]]));
        // Apenas uma consulta de contato pode conferir o CPF desta MRH em memória.
        if(conferir&&String(r.DS_ID).trim()===conferir)linha.documentos=[r.RA_CPF,r.DS_CPF];
        return linha;
      })};
  }catch(e){return {falha:e.name==='TimeoutError'?'tempo':'rede'};}
}

const falhas={
  sessao:'o Portal voltou ao login. Confira a sessão e o acesso da conta ao módulo MRH.',
  html:'o Portal retornou uma tela HTML em vez da lista. Confira se a conta abre Rescisões Encerradas.',
  json:'o Portal não retornou JSON válido.',
  recusada:'o Portal recusou a consulta. Confira o acesso a Rescisões Encerradas.',
  formato:'o formato dos dados do Portal mudou ou não contém identificadores de MRH.',
  tempo:'o Portal levou mais de 45 segundos para responder. Reduza o período.',
  rede:'a conexão com o Portal foi interrompida ou redirecionada para outro domínio.'
};

export async function consultar(frame,periodo,rota=caminho){
  const data=[],vistos=new Set();
  let total,primeiraSemTotal=false;
  for(let page=1;page<=100;page++){
    const falhar=msg=>erro('Rescisões Encerradas, página '+page+' — '+msg,502);
    const r=await frame.evaluate(lerPagina,{...periodo,page,rota}).catch(()=>null);
    if(!r)falhar('a sessão do Portal mudou durante a consulta. Verifique se há uma etapa adicional no login.');
    if(r.falha==='http'){
      const detalhe={401:'sessão não autenticada',403:'acesso negado ao módulo MRH',404:'consulta não encontrada',429:'limite de consultas atingido'};
      falhar('HTTP '+Number(r.status)+' — '+(detalhe[r.status]||'erro no Portal GPS')+'.');
    }
    if(r.falha)falhar(falhas[r.falha]||'resposta inesperada.');
    if(periodo.conferir){
      const achados=r.data.filter(item=>String(item.DS_ID).trim()===periodo.conferir);
      if(achados.length>1)falhar('o Portal retornou mais de um vínculo para a mesma MRH.');
      if(achados.length)return achados;
    }
    // Zero não limita a leitura. Algumas consultas devolvem a lista inteira
    // para qualquer page. Só encerrar nesse caso se a resposta for idêntica.
    if(page===2&&primeiraSemTotal&&r.total===0&&r.data.length===data.length&&
      JSON.stringify(r.data)===JSON.stringify(data))return data;
    if(page===1)primeiraSemTotal=r.total===0;
    if(r.total>0){
      if(total!==undefined&&total!==r.total)falhar('o total mudou durante a leitura. Sincronize novamente.');
      total=r.total;
    }
    for(const linha of r.data){
      const id=String(linha.DS_ID);
      if(vistos.has(id))falhar('o Portal repetiu uma MRH. Nenhuma alteração foi salva. Reduza o período.');
      vistos.add(id);
      data.push(linha);
    }
    if(data.length>30000||total>30000)falhar('mais de 30.000 registros. Reduza o período.');
    if(total!==undefined&&(data.length>total||(!r.data.length&&data.length!==total)))
      falhar('o Portal informou '+total+' registros e enviou '+data.length+'. Nenhuma alteração foi salva.');
    if(!r.data.length||data.length===total)return data;
  }
  erro('Limite de 100 páginas atingido. Selecione um período menor.',502);
}

// Inicializa o módulo no Portal quando a árvore do Ext JS está disponível.
async function abrirModulo(page){
  let rota=caminho,alvo;
  function observar(req){
    const u=new URL(req.url());
    if(u.origin===origem&&/\/Rescisao\/BuscarRescisoesEncerradas\/?$/i.test(u.pathname)){
      rota=u.pathname;
      alvo=req.frame();
    }
  }
  page.on('request',observar);
  try{
    for(const nivel of ['Gestão de Pessoas','1.MRH','1.2 Rescisão','1.2.2 Res Encerradas']){
      await page.waitForFunction(nome=>{
        const normal=s=>s.normalize('NFD').replace(/[\u0300-\u036f.\s]/g,'').toLowerCase();
        const itens=Array.from(document.querySelectorAll('.x-tree-node-text,.x-tree-node-anchor,.x-tree-node-el a span,.x-tree-cell-inner span'));
        const el=itens.find(e=>e.getClientRects().length&&normal(e.textContent)===normal(nome));
        if(!el)return false;
        const linha=el.closest('tr,.x-tree-node-el,.x-grid-item')||el.parentElement;
        if(!linha.closest('.x-grid-tree-node-expanded,.x-tree-node-expanded,[aria-expanded="true"]'))
          (linha.querySelector('.x-tree-expander,.x-tree-ec-icon')&&!nome.includes('Encerradas')?
            linha.querySelector('.x-tree-expander,.x-tree-ec-icon'):el).click();
        return true;
      },{timeout:nivel==='Gestão de Pessoas'?8000:3500},nivel);
    }
    await page.waitForNetworkIdle({idleTime:600,timeout:5000}).catch(()=>{});
  }catch{
    // Algumas versões carregam o menu em outro frame. A consulta direta usa a mesma sessão.
  }finally{page.off('request',observar);}
  const frame=[alvo,...page.frames()].find(f=>f&&!f.detached&&f.url().startsWith(origem+'/')&&
    (f===alvo||/\/Rescisao\//i.test(f.url())));
  return {frame:frame||page,rota};
}

export function sincronizarPortal(periodo,launch){
  return executarPortal(periodo,launch);
}

export async function localizarDocumento(frame,rota,pessoa){
  const conferir=String(pessoa.mrh).trim();
  const base=dia(pessoa.dia);
  if(!base||!/^\d{1,20}$/.test(conferir))erro('Confira a MRH e o último dia de trabalho.',422);
  const limite=n=>new Date(Date.parse(base)+n*86400000).toISOString().slice(0,10).replaceAll('-','');
  // A data usada pelo filtro do Portal pode diferir do último dia efetivo.
  for(const margem of [31,90]){
    const periodo={de:limite(-margem),ate:limite(margem),conferir};
    const registros=await consultar(frame,periodo,rota);
    const item=registros.find(r=>String(r.DS_ID).trim()===conferir);
    if(!item)continue;
    const [atual]=normalizar([item]);
    if(atual.bloqueada)erro('Esta MRH está bloqueada no Portal. Atualize a sincronização.',422);
    if(atual.dados.matricula!==pessoa.dados.matricula||atual.dados.filial!==pessoa.dados.filial)
      erro('A matrícula ou a filial da MRH diverge do cadastro do RH. Confira o vínculo no Portal.',422);
    const cpfs=new Set(item.documentos.map(v=>String(v??'').replace(/[.\s-]/g,'')).filter(v=>/^\d{11}$/.test(v)));
    if(cpfs.size>1)erro('O Portal retornou CPFs divergentes para esta MRH. Confira o vínculo no Portal.',422);
    if(!cpfs.size)erro('O Portal não retornou um CPF completo para esta MRH. Confira a permissão da conta ou informe o telefone manualmente.',422);
    return [...cpfs][0];
  }
  erro('MRH não encontrada em Rescisões Encerradas até 90 dias antes ou depois do último dia. Confira o acesso da conta à filial e o status da MRH.',422);
}

export function consultarTelefone(pessoa,log){
  return executarPortal({de:pessoa.dia,ate:pessoa.dia},undefined,pessoa,log);
}

async function executarPortal(periodo,launch=opts=>puppeteer.launch(opts),pessoa,log=()=>{}){
  const de=dia(periodo?.de),ate=dia(periodo?.ate);
  if(!de||!ate||de>ate)erro('Confira o período da sincronização.');
  const {RH_PORTAL_USUARIO:usuario,RH_PORTAL_SENHA:senha}=process.env;
  if(!usuario||!senha)erro('Configure RH_PORTAL_USUARIO e RH_PORTAL_SENHA no Backend.',503);
  if(emCurso||(!pessoa&&Date.now()<proximo))erro('Aguarde um minuto antes de iniciar outra consulta ao Portal.',429);
  emCurso=true;
  if(!pessoa)proximo=Date.now()+60000;
  let browser,timer,expirou=false;
  let aviso='Não foi possível abrir o Portal GPS no servidor. Confira o Chromium e o acesso à rede.';
  try{
    if(pessoa)log('chromium');
    browser=await launch({headless:true,executablePath:process.env.RH_CHROMIUM||'/usr/bin/chromium',
      args:['--no-sandbox','--disable-dev-shm-usage'],timeout:15000,
      env:{PATH:process.env.PATH,HOME:process.env.HOME||'/tmp',LANG:'pt_BR.UTF-8'}});
    timer=setTimeout(()=>{expirou=true;browser.close().catch(()=>{}); },120000);
    const page=await browser.newPage();
    await page.goto(origem+'/GPS/Login.aspx',{waitUntil:'domcontentloaded',timeout:25000});
    const login='#txtUsername-inputEl',pwd='#txtPassword-inputEl';
    await page.waitForSelector(login,{visible:true,timeout:15000});
    if(new URL(page.url()).origin!==origem)throw Error();
    aviso='O Portal não confirmou o login. Verifique as credenciais e possíveis etapas adicionais.';
    await page.type(login,usuario);
    if(new URL(page.url()).origin!==origem)throw Error();
    await page.type(pwd,senha);
    await page.click('#btnLogin');
    await page.waitForFunction(()=>location.origin==='https://portal.gpssa.com.br' &&
      !/\/Login\.aspx/i.test(location.pathname)&&!document.querySelector('#txtPassword-inputEl'),{timeout:30000});
    aviso='O Portal não terminou de abrir o painel após o login.';
    await page.waitForFunction(()=>document.readyState==='complete'&&document.body?.childElementCount>0,{timeout:20000});
    if(pessoa)log('login concluido');
    const {frame,rota}=await abrirModulo(page);
    aviso='O Portal interrompeu a consulta de Rescisões Encerradas.';
    const periodoPortal={de:de.replaceAll('-',''),ate:ate.replaceAll('-','')};
    if(!pessoa)return await consultar(frame,periodoPortal,rota);
    log('conferindo vinculo');
    const cpf=await localizarDocumento(frame,rota,pessoa);
    aviso='Não foi possível concluir a consulta do G360.';
    log('vinculo conferido');
    return await abrirContato(page,pessoa,cpf,log);
  }catch(e){
    if(expirou)erro('O Portal excedeu dois minutos. Selecione um período menor.',504);
    if(e.statusRh)throw e;
    erro(aviso,502);
  }
  finally{
    clearTimeout(timer);
    if(browser)await browser.close().catch(()=>{});
    emCurso=false;
  }
}
