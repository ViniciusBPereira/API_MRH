import {erro} from './portal.js';

const origem='https://portal.gpssa.com.br';
const aguardar=ms=>new Promise(r=>setTimeout(r,ms));
async function localizar(browser,teste){
  for(let i=0;i<36;i++){
    for(const p of await browser.pages())for(const frame of p.frames()){
      if(!frame.url().startsWith(origem+'/'))continue;
      try{if(await teste(frame))return frame;}catch{ /* O Portal pode substituir o frame durante a navegação. */ }
    }
    await aguardar(350);
  }
  return null;
}

// Executada no frame de busca. Nunca escolher a primeira linha por posição.
export function identificarLupa(cpf,nome){
  const normal=v=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
  const visivel=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const celulas=r=>[...r.querySelectorAll('td,[role=gridcell],.x-grid-cell')].filter(c=>
    c.closest('tr,[role=row],.x-grid-item')===r&&visivel(c));
  const linhas=[...document.querySelectorAll('tr,[role=row],.x-grid-item')].filter(visivel)
    .map(celulas).filter(cs=>cs.some(c=>c.innerText.replace(/\D/g,'').length===11));
  if(!linhas.length)return {erro:'vazio'};
  const iguais=linhas.filter(cs=>cs.some(c=>c.innerText.replace(/\D/g,'')===cpf));
  if(!iguais.length)return {erro:'cpf'};
  if(iguais.length!==1)return {erro:'duplicado'};
  const esperado=normal(nome);
  const confere=iguais[0].some(c=>{
    const valor=normal(c.innerText);
    if(!valor||!esperado)return false;
    if(valor===esperado)return true;
    // Alguns cadastros cortam o fim do nome. Não aceitar iniciais nem nomes parciais curtos.
    const [curto,longo]=valor.length<esperado.length?[valor,esperado]:[esperado,valor];
    return curto.length>=30&&curto.split(' ').length>=3&&longo.startsWith(curto);
  });
  if(!confere)return {erro:'nome'};
  const seletor='.x-action-col-icon,.x-action-col-0,.x-grid-command,.icon-magnifier,[class*="magnifier" i],[title*="consult" i],[aria-label*="consult" i]';
  const acoes=iguais[0].flatMap(c=>[...c.querySelectorAll(seletor)].filter(visivel));
  const candidatos=acoes.length?acoes:[...iguais[0][0].querySelectorAll('img,button,a,[role=button]')].filter(visivel);
  const unicos=candidatos.filter(c=>!candidatos.some(outro=>outro!==c&&c.contains(outro)));
  return unicos.length===1?{elemento:unicos[0]}:{erro:'lupa'};
}

async function pesquisar(busca,cpf,nome,log){
  const pagina=busca.page();
  await pagina.keyboard.type(cpf,{delay:25});
  const botao=await busca.evaluateHandle(cpf=>{
    if(document.activeElement?.value?.replace(/\D/g,'')!==cpf)return null;
    return [...document.querySelectorAll('button,.x-btn-inner,a,input[type=submit]')].find(e=>
      e.getClientRects().length&&/^pesquisar$/i.test((e.innerText||e.value||'').trim()));
  },cpf);
  if(!botao.asElement())erro('Confira o campo Candidato/Colaborador e o botão Pesquisar no Portal.',502);
  let retorno='';
  const observar=async res=>{
    const url=new URL(res.url());
    if(url.origin!==origem||!/^\/PTC_DDD\/Usuarios\/BuscarUsuariosPorNomeCpf\/?$/i.test(url.pathname)||
      res.request().frame()!==busca||res.request().method()!=='POST')return;
    log('pesquisa HTTP='+res.status());
    if(!res.ok()){retorno='recusada';return;}
    try{
      const json=await res.json();
      const lista=json?.data?.data??json?.data;
      if(Array.isArray(lista))retorno=!lista.length?'ausente':
        lista.some(r=>String(r?.cpf??'').replace(/\D/g,'')===cpf)?'grade':'cpf';
      log('resposta='+(retorno||'formato_desconhecido'));
    }catch{log('resposta ilegivel');}
  };
  const mensagens={
    vazio:'A grade do Portal não exibiu resultados após Pesquisar.',
    recusada:'O Portal recusou a pesquisa por CPF. Confira a sessão e a permissão da conta.',
    ausente:'O Portal não encontrou usuário para o CPF da MRH.',
    grade:'A pesquisa encontrou o CPF, mas a grade do Portal não exibiu a linha correspondente.',
    cpf:'O CPF exibido na pesquisa difere do CPF da MRH.',
    duplicado:'O Portal exibiu mais de uma linha com o mesmo CPF. Confira o cadastro.',
    nome:'O CPF confere, mas o nome no Portal diverge do nome na MRH.',
    lupa:'CPF e nome conferidos. Não foi possível identificar uma única lupa na linha do Portal.'
  };
  pagina.on('response',observar);
  let motivo='vazio';
  try{
    log('clicando pesquisar');
    await botao.asElement().click();
    for(let i=0;i<30;i++){
      await aguardar(400);
      if(['recusada','ausente','cpf'].includes(retorno))erro(mensagens[retorno],422);
      const resultado=await busca.evaluateHandle(identificarLupa,cpf,nome);
      try{
        const anterior=motivo;
        motivo=await resultado.evaluate(r=>r.erro);
        if(!i||anterior!==motivo||i===29){
          const contagens=await busca.evaluate(()=>['tr,[role=row],.x-grid-item','td,[role=gridcell],.x-grid-cell','.x-action-col-icon,.x-grid-command,.icon-magnifier']
            .map(s=>[...document.querySelectorAll(s)].filter(e=>e.getClientRects().length).length));
          log('grade='+(motivo||'confirmada')+' linhas='+contagens[0]+' celulas='+contagens[1]+' icones='+contagens[2]);
        }
        if(motivo)continue;
        const acao=await resultado.getProperty('elemento');
        try{await acao.asElement().click();log('lupa clicada');return;}
        finally{await acao.dispose().catch(()=>{});}
      }finally{await resultado.dispose().catch(()=>{});}
    }
  }finally{
    pagina.off('response',observar);
    await botao.dispose().catch(()=>{});
  }
  log('fim da busca retorno='+(retorno||'POST_nao_observado')+' grade='+motivo);
  erro(mensagens[motivo==='vazio'&&retorno?retorno:motivo],422);
}

// Consulta sob demanda, em um Chromium exclusivo, usando os controles do Portal.
export async function abrirContato(page,pessoa,cpf,log=()=>{}){
  const browser=page.browser();
  const nome=pessoa.dados.nome;
  // A árvore do Ext JS pode carregar cada nível sob demanda, inclusive em outro frame.
  const avancos=new WeakMap();
  let nivel=0;
  const menu=await localizar(browser,async frame=>{
    const anterior=avancos.get(frame);
    const alvo=await frame.evaluateHandle(anterior=>{
      const normal=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
      const itens=[...document.querySelectorAll('.x-tree-node-text,.x-tree-node-anchor,.x-tree-node-el a span,.x-tree-cell-inner span,.x-tree-cell-inner,[role=treeitem]')]
        .filter(e=>e.getClientRects().length);
      const achar=nome=>itens.findLast(e=>normal(e.innerText||e.textContent).replace(/^\d+/,'').startsWith(nome));
      const link=achar('buscarusuariopornome')||achar('gpsvcbuscarusuariopornome');
      if(link)return {passo:3,elemento:link};
      const documentos=achar('documentosecontratos');
      const pasta=documentos||achar('gestaodepessoas');
      if(!pasta)return {passo:0};
      const passo=documentos?2:1;
      const linha=pasta.closest('.x-tree-node-el,tr,.x-grid-item,[role=treeitem]')||pasta.parentElement;
      const seta=linha.querySelector('.x-tree-expander,.x-tree-ec-icon,.x-tree-elbow-plus,.x-tree-elbow-end-plus');
      const aberta=linha.matches('.x-grid-tree-node-expanded,.x-tree-node-expanded,[aria-expanded="true"]')||
        linha.querySelector('.x-tree-elbow-minus,.x-tree-elbow-end-minus')||
        linha.closest('table.x-grid-tree-node-expanded,.x-grid-item.x-grid-tree-node-expanded');
      if(aberta||anterior?.passo>passo)return {passo};
      if(anterior?.passo===passo){
        if(anterior.duplo||Date.now()-anterior.quando<2200)return {passo};
        return {passo,elemento:pasta,duplo:true};
      }
      return {passo,elemento:seta||pasta,duplo:!seta};
    },anterior);
    try{
      const {passo,duplo,clicar}=await alvo.evaluate(v=>({passo:v.passo,duplo:v.duplo,clicar:!!v.elemento}));
      nivel=Math.max(nivel,Math.min(passo,2));
      if(!clicar)return false;
      // O Ext JS pode exigir a sequência de eventos do mouse, inclusive dblclick.
      const elemento=await alvo.getProperty('elemento');
      try{
        await elemento.asElement().click({clickCount:duplo?2:1,delay:35});
        avancos.set(frame,{passo,duplo,quando:Date.now()});
        return passo===3;
      }finally{await elemento.dispose();}
    }finally{await alvo.dispose();}
  });
  log(menu?'menu localizado':'menu ausente nivel='+nivel);
  if(!menu){
    const faltou=['Gestão de Pessoas','Gestão de Pessoas → 4. Documentos e Contratos','4. Documentos e Contratos → 4.1 Buscar Usuário por Nome ou CPF'];
    // O Portal pode servir a tela por GET na mesma rota da pesquisa por POST.
    // Nunca passar CPF pela URL ou reutilizar o idSiga de outra sessão.
    const url=origem+'/PTC_DDD/Usuarios/BuscarUsuariosPorNomeCpf';
    const resposta=await page.goto(url,{waitUntil:'domcontentloaded',timeout:12000}).catch(()=>null);
    if(!resposta?.ok()||!page.url().startsWith(origem+'/')||!resposta.headers()['content-type']?.includes('text/html'))
      erro('Menu não localizado — '+faltou[nivel]+'. A rota de pesquisa não abriu a tela da lupa. Confira o endereço da tela e a permissão da conta.',502);
  }
  const busca=await localizar(browser,f=>f.evaluate(()=>{
    const label=[...document.querySelectorAll('label,td,span,div')].find(e=>e.getClientRects().length&&/^candidato\s*\/\s*colaborador\s*:?$/i.test(e.innerText?.trim()));
    if(!label)return false;
    let input=label.control||document.getElementById(label.htmlFor);
    for(let p=label;p&&!input;p=p.parentElement)input=[...p.querySelectorAll('input[type=text],input:not([type])')].find(i=>i.getClientRects().length);
    if(!input)return false;
    input.focus();input.select();
    return document.activeElement===input;
  }));
  if(!busca)erro(menu?'Campo Candidato/Colaborador não encontrado no Portal.':'A opção de busca não apareceu no menu e o endereço direto não exibiu o formulário da lupa.',502);
  log('campo localizado');
  await pesquisar(busca,cpf,nome,log);
  const perfil=await localizar(browser,f=>/^\/g360_ddd(?:\/|$)/i.test(new URL(f.url()).pathname)&&f.evaluate(async cpf=>{
    const texto=document.body?.innerText||'';
    if(![...texto.matchAll(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g)].some(m=>m[0].replace(/\D/g,'')===cpf))return false;
    const b=[...document.querySelectorAll('button,a,span,input,div')].reverse().find(e=>e.getClientRects().length&&/^consultar contato$/i.test((e.innerText||e.value||'').trim()));
    if(!b)return false;
    b.click();return true;
  },cpf));
  if(!perfil)erro('Não foi possível confirmar o perfil G360 e o botão Consultar Contato.',422);
  log('perfil confirmado e contato solicitado');
  for(let i=0;i<30;i++){
    await aguardar(400);
    if(!perfil.url().startsWith(origem+'/'))break;
    const numeros=await perfil.evaluate(cpf=>{
      if(![...document.body.innerText.matchAll(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g)].some(m=>m[0].replace(/\D/g,'')===cpf))return [];
      const blocos=[...document.querySelectorAll('[role=dialog],.x-window,.modal,header,aside,[class*=contato],a[href^="tel:"]')].filter(e=>e.getClientRects().length);
      const linhas=document.body.innerText.split('\n').filter(l=>/telefone|whatsapp|celular|\(\d{2}\)\s*9?\d{4}/i.test(l));
      const texto=[...blocos.map(b=>b.innerText),...linhas].join('\n');
      return [...texto.matchAll(/(?:^|[^\d.])((?:\+?55[ -]?)?\(?[1-9]{2}\)?[ -]?(?:9[ ]?\d{4}|[2-5]\d{3})[ -]?\d{4})(?!\d)/gm)]
        .map(m=>m[1]).filter(n=>n.replace(/\D/g,'')!==cpf);
    },cpf);
    if(numeros.length)return numeros;
  }
  erro('O G360 não exibiu telefone após Consultar Contato. Confira a permissão ou informe o número manualmente.',422);
}
