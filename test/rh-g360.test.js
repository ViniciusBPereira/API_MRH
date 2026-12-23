import {rotasContato} from '../src/modules/rh/contatos.js';
import puppeteer from 'puppeteer';
import assert from 'node:assert/strict';
import {abrirContato,identificarLupa,consultarContato} from '../src/modules/rh/g360.js';
import test from 'node:test';
for(const estado of ['fechado','parcial','aberto','duplo','direto'])test('RH • menu '+estado+', homônimos, lupa e telefone G360',{skip:!process.env.TEST_RH_CHROMIUM},async()=>{
const browser=await puppeteer.launch({headless:true,executablePath:process.env.TEST_RH_CHROMIUM,args:['--disable-background-networking']});
try{
 const p=await browser.newPage();
 await p.setRequestInterception(true);
 p.on('request',async req=>{
  const u=new URL(req.url());
  const tela=body=>req.respond({status:200,contentType:'text/html; charset=utf-8',body});
  if(req.method()==='POST'&&u.pathname==='/PTC_DDD/Usuarios/BuscarUsuariosPorNomeCpf')
    return req.respond({status:200,contentType:'application/json',body:JSON.stringify({data:{data:[{nome:'EXEMPLO LOCAL',cpf:'00000000000'}],count:0},total:0})});
  if(u.pathname==='/GPS/Home'&&estado==='direto')return tela('<div>Sem menu</div>');
  if(u.pathname==='/GPS/Home')return tela(`<iframe src="/Menu"></iframe><iframe name="resultado"></iframe>`);
  if(u.pathname==='/Menu')return tela(`<div class="x-tree-node-el ${estado==='fechado'?'':'x-tree-node-expanded'}">
    <button class="x-tree-ec-icon" onclick="document.getElementById('docs').hidden=!document.getElementById('docs').hidden"></button>
    <a><span>Gestão de Pessoas</span></a></div>
    <section id="docs" ${estado==='fechado'?'hidden':''}>
      <table><tr><td class="x-tree-cell-inner"><button class="x-tree-expander" onmousedown="if(event.isTrusted && '${estado}'!=='duplo')setTimeout(()=>document.getElementById('opcoes').hidden=false,500)"></button>
      <span class="x-tree-node-text " ondblclick="document.getElementById('opcoes').hidden=false">4. Documentos e Contratos</span></td></tr></table>
      <div id="opcoes" ${estado==='aberto'?'':'hidden'}>
        <span class="x-tree-node-text" onclick="location.href='/erro'">4.1 - Card - Gestão do Colaborador</span>
        <div class="x-tree-cell-inner"><span class="x-tree-node-text" onclick="parent.frames.resultado.location.href='/Busca'">4.1 Buscar Usuário por Nome ou CPF</span></div>
      </div>
    </section>`);
  if(u.pathname==='/Busca'||(estado==='direto'&&req.method()==='GET'&&u.pathname==='/PTC_DDD/Usuarios/BuscarUsuariosPorNomeCpf'&&!u.search))return tela(`<label for="nome">Candidato/Colaborador:</label><input id="nome" type="text"/>
  <button onmousedown="if(document.getElementById('nome').value==='00000000000')fetch('/PTC_DDD/Usuarios/BuscarUsuariosPorNomeCpf',{method:'POST'}).then(()=>document.querySelector('table').hidden=false)">Pesquisar</button>
  <table hidden><tr><td><button onclick="location.href='/erro'">Lupa 1</button></td><td>111.111.111-11</td><td>EXEMPLO LOCAL</td></tr>
  <tr><td><button onclick="location.href='/g360_ddd/?id=ficticio'">Lupa 2</button></td><td>000.000.000-00</td><td>EXEMPLO LOCAL</td></tr></table>`);
  if(u.pathname==='/g360_ddd/')return tela(`<h1>EXEMPLO LOCAL</h1><p>CPF 000.000.000-00</p><button onclick="document.querySelector('aside').innerText='Telefone (11) 90000-0000'">Consultar Contato</button><aside>********</aside>`);
  return req.respond({status:404,body:''});
 });
 await p.goto('https://portal.gpssa.com.br/GPS/Home');
 const logs=[];
 const telefones=await abrirContato(p,{dados:{nome:'EXEMPLO LOCAL'}},'00000000000',msg=>logs.push(msg));
 assert.ok(logs.includes('pesquisa HTTP=200'));
 assert.ok(logs.includes('lupa clicada'));
 assert.ok(logs.some(l=>l.startsWith('grade=confirmada')));
 assert.doesNotMatch(logs.join(' '),/EXEMPLO|00000000000|90000-0000|ficticio|https:/);
 assert.deepEqual([...new Set(telefones)],['(11) 90000-0000']);

}finally{await browser.close();}

});

test('RH • grade Ext JS, nome cortado, divergência e ausência de lupa',{skip:!process.env.TEST_RH_CHROMIUM},async()=>{
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.TEST_RH_CHROMIUM,args:['--disable-background-networking']});
  try{
    const p=await browser.newPage();
    const nome='EXEMPLO FICTICIO DE CADASTRO SILVA';
    const linha='<div role="row"><div role="gridcell"><i class="icon-magnifier">Lupa</i></div><div role="gridcell">000.000.000-00</div><div role="gridcell">'+nome.slice(0,30)+'</div></div>';
    const avaliar=async (html,valor=nome)=>{
      await p.setContent(html);
      const r=await p.evaluateHandle(identificarLupa,'00000000000',valor);
      return r.evaluate(v=>v.erro||v.elemento.innerText);
    };
    assert.equal(await avaliar(linha),'Lupa');
    assert.equal(await avaliar(linha,nome.slice(0,12)),'nome');
    assert.equal(await avaliar(linha,'OUTRO NOME'),'nome');
    assert.equal(await avaliar(linha.replace('000-00','000-01')),'cpf');
    assert.equal(await avaliar(linha+linha),'duplicado');
    assert.equal(await avaliar(linha.replace('icon-magnifier','sem-acao')),'lupa');
    assert.equal(await avaliar('<div></div>'),'vazio');
  }finally{await browser.close();}
});

test('RH • erro do painel correlaciona diagnóstico sem registrar a MRH',async t=>{
  const logs=[];
  t.mock.method(console,'info',(...args)=>logs.push(args.join(' ')));
  let rota;
  rotasContato({get(){},put(){},post(path,_,fn){if(path.endsWith('/g360'))rota=fn;}},
    {query:async()=>({rows:[]})},()=>{});
  await assert.rejects(rota({params:{mrh:'registro-privado'}},{}),e=>{
    const id=e.message.match(/G360-D2 ([a-f0-9]{8})/i)?.[1];
    return e.statusRh===404&&!!id&&logs.some(l=>l.includes('id='+id)&&l.includes('falha status=404'));
  });
  assert.doesNotMatch(logs.join(' '),/registro-privado/);
});

test('RH • contato G360 repete só o clique ignorado e respeita bloqueio e carregamento',{skip:!process.env.TEST_RH_CHROMIUM},async()=>{
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.TEST_RH_CHROMIUM,args:['--disable-background-networking']});
  try{
    const p=await browser.newPage();
    await p.setRequestInterception(true);
    p.on('request',req=>{
      if(req.url().endsWith('/consulta'))return setTimeout(()=>req.respond({status:200,body:'ok'}),3800);
      return req.respond({status:200,contentType:'text/html',body:'<body></body>'});
    });
    await p.goto('https://portal.gpssa.com.br/g360_ddd/');
    const executar=async evento=>{
      await p.setContent('<p>CPF 000.000.000-00</p><div id="fone">********</div><button onclick="if(event.isTrusted){this.value++;'+evento+'}" value="0"><span>Consultar Contato</span></button>');
      return consultarContato(p.mainFrame(),'00000000000',()=>{});
    };
    const cliques=()=>p.$eval('button',b=>Number(b.value));
    assert.deepEqual(await executar("if(this.value==2)fone.innerText='11900000000'"),['11900000000']);
    assert.equal(await cliques(),2);
    assert.deepEqual(await executar("fetch('/consulta').then(()=>fone.innerText='11900000000')"),['11900000000']);
    assert.equal(await cliques(),1);
    await assert.rejects(executar("fone.innerText='Acesso negado'"),/recusou/);
    assert.equal(await cliques(),1);
    await assert.rejects(executar("document.querySelector('p').innerText='CPF 111.111.111-11'"),/perfil mudou/);
    assert.equal(await cliques(),1);
  }finally{await browser.close();}
});
