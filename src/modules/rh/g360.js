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

// Consulta sob demanda, em um Chromium exclusivo, usando os controles do Portal.
export async function abrirContato(page,pessoa,cpf){
  const browser=page.browser();
  const nome=pessoa.dados.nome;
  // A árvore do Ext JS pode carregar cada nível sob demanda, inclusive em outro frame.
  const avancos=new WeakMap();
  let nivel=0;
  const menu=await localizar(browser,async frame=>{
    const anterior=avancos.get(frame)||0;
    const atual=await frame.evaluate(anterior=>{
      const normal=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
      const itens=[...document.querySelectorAll('.x-tree-node-text,.x-tree-node-anchor,.x-tree-node-el a span,.x-tree-cell-inner span,.x-tree-cell-inner,[role=treeitem]')]
        .filter(e=>e.getClientRects().length);
      const achar=nome=>itens.findLast(e=>normal(e.innerText||e.textContent).replace(/^\d+/,'').startsWith(nome));
      const link=achar('buscarusuariopornome');
      if(link){link.click();return 3;}
      const documentos=achar('documentosecontratos');
      const pasta=documentos||achar('gestaodepessoas');
      if(!pasta)return 0;
      const passo=documentos?2:1;
      if(anterior>=passo)return anterior;
      const linha=pasta.closest('.x-tree-node-el,tr,.x-grid-item,[role=treeitem]')||pasta.parentElement;
      const seta=linha.querySelector('.x-tree-expander,.x-tree-ec-icon,.x-tree-elbow-plus,.x-tree-elbow-end-plus');
      const aberta='.x-grid-tree-node-expanded,.x-tree-node-expanded,[aria-expanded="true"]';
      if(!linha.matches(aberta)&&!linha.querySelector('.x-tree-elbow-minus,.x-tree-elbow-end-minus')&&
        !linha.closest('table.x-grid-tree-node-expanded,.x-grid-item.x-grid-tree-node-expanded')){
        (seta||pasta).click();
      }
      return passo;
    },anterior);
    nivel=Math.max(nivel,atual);
    avancos.set(frame,Math.max(anterior,atual));
    return atual===3;
  });
  if(!menu){
    const faltou=['Gestão de Pessoas','Gestão de Pessoas → 4. Documentos e Contratos','4. Documentos e Contratos → 4.1 Buscar Usuário por Nome ou CPF'];
    erro('Menu não localizado no Portal — '+faltou[nivel]+'. Confira o acesso da conta.',502);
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
  if(!busca)erro('Campo Candidato/Colaborador não encontrado no Portal.',502);
  await busca.page().keyboard.type(nome);
  const pesquisou=await busca.evaluate(()=>{
    const b=[...document.querySelectorAll('button,.x-btn-inner,a,input[type=submit]')].find(e=>e.getClientRects().length&&/^pesquisar$/i.test((e.innerText||e.value||'').trim()));
    b?.click();return !!b;
  });
  if(!pesquisou)erro('Botão Pesquisar indisponível no Portal.',502);
  const abriu=await busca.waitForFunction((cpf,nome)=>{
    const normal=v=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').trim().toUpperCase();
    const linhas=[...document.querySelectorAll('tr,.x-grid-item')].filter(r=>r.getClientRects().length&&
      [...r.querySelectorAll('td')].some(c=>c.innerText.replace(/\D/g,'')===cpf)&&
      [...r.querySelectorAll('td')].some(c=>normal(c.innerText)===normal(nome)));
    const linha=linhas.find(r=>!linhas.some(outro=>outro!==r&&r.contains(outro)));
    const lupa=linha?.querySelector('.x-action-col-icon,.x-grid-command,.x-action-col-0,td:first-child img,td:first-child a,td:first-child button');
    if(!lupa)return false;
    lupa.click();return true;
  },{timeout:12000,polling:400},cpf,nome).catch(()=>null);
  if(!abriu)erro('Não foi possível confirmar o cadastro ou abrir a lupa. Confira o nome no Portal.',422);
  const perfil=await localizar(browser,f=>/^\/g360_ddd(?:\/|$)/i.test(new URL(f.url()).pathname)&&f.evaluate(async cpf=>{
    const texto=document.body?.innerText||'';
    if(![...texto.matchAll(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g)].some(m=>m[0].replace(/\D/g,'')===cpf))return false;
    const b=[...document.querySelectorAll('button,a,span,input,div')].reverse().find(e=>e.getClientRects().length&&/^consultar contato$/i.test((e.innerText||e.value||'').trim()));
    if(!b)return false;
    b.click();return true;
  },cpf));
  if(!perfil)erro('Não foi possível confirmar o perfil G360 e o botão Consultar Contato.',422);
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
