import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import jwt from 'jsonwebtoken';
import puppeteer from 'puppeteer';
import {setupDatabase} from './database.js';
import {criarRascunho,escolherSugestao} from '../src/modules/regulatorio/rascunho-outlook.js';

const base64=Buffer.from('PK\x03\x04teste','latin1').toString('base64');
const item=(gerente,email='')=>({gerente,email,assunto:gerente+' - ASOs',texto:'Olá\nTeste',arquivo:'ASOs - '+gerente+'.xlsx',base64});

test('fila de rascunhos: permissões, situações, parada da sessão e descarte das planilhas',async t=>{
  process.env.JWT_SECRET='asos-secret-only-for-integration-testing';
  const db=await setupDatabase();
  t.after(()=>db.close());
  const {default:app}=await import('../src/app.js');
  const {definirCriacaoParaTeste,iniciarFila}=await import('../src/modules/asos/fila.js');
  t.after(()=>definirCriacaoParaTeste());
  const server=app.listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  t.after(()=>new Promise(r=>server.close(r)));
  async function usuario(features,role='user'){
    const id=randomUUID(),sessao=randomUUID();
    await db.query('INSERT INTO platform_users(id,nome,email,senha_hash,ativo,role,permissions) VALUES($1,$2,$3,$4,true,$5,$6)',[id,'Pessoa',id+'@example.test','x',role,features?{asos:features}:{}]);
    await db.query("INSERT INTO platform_sessions(id,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[sessao,id]);
    return jwt.sign({},process.env.JWT_SECRET,{subject:id,jwtid:sessao,issuer:'qualidade-platform',audience:'qualidade-web'});
  }
  const chamar=async(token,method,path,body)=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/asos'+path,{method,headers:{'Content-Type':'application/json',...(token&&{Authorization:'Bearer '+token})},body:body&&JSON.stringify(body)});
    return {status:r.status,data:await r.json()};
  };
  const admin=await usuario(null,'admin'),leitor=await usuario(['view']),operador=await usuario(['view','operar','configurar']),remetente=await usuario(['view','operar','enviar']);
  assert.equal((await chamar(null,'GET','/lote')).status,401);
  assert.equal((await chamar(admin,'GET','/lote')).status,403);
  assert.equal((await chamar(leitor,'POST','/lotes',{rascunhos:[item('Ana')]})).status,403);
  assert.equal((await chamar(leitor,'PUT','/gerentes',{linhas:[]})).status,403);

  const linhas=[{cr:'100',gerente:'ANA',email:''},{cr:'200',gerente:'BRUNO',email:'bruno@example.test'}];
  assert.equal((await chamar(operador,'PUT','/gerentes',{linhas})).data.total,2);
  assert.equal((await chamar(operador,'PUT','/gerentes',{linhas:[...linhas,linhas[0]]})).status,400);
  assert.deepEqual((await chamar(leitor,'GET','/gerentes')).data,linhas);

  for(const ruim of [{...item('Ana'),base64:'AAAA'},{...item('Ana'),arquivo:'../x.xlsx'},{...item('Ana'),email:'a@b.c, d@e.f'},{...item('Ana'),assunto:'a\nb'}])
    assert.equal((await chamar(operador,'POST','/lotes',{rascunhos:[ruim]})).status,400);

  // Um lote grande passa do limite geral de 4 MB, mas só para quem pode operar.
  const grande={rascunhos:[{...item('Ana'),base64:'A'.repeat(5*1024*1024)}]};
  assert.equal((await chamar(operador,'POST','/lotes',grande)).status,400);
  assert.equal((await chamar(leitor,'POST','/lotes',grande)).status,403);
  assert.equal((await chamar(operador,'PUT','/gerentes',{linhas:grande.rascunhos})).status,413);

  const pedidos=[];
  let sessao=true;
  definirCriacaoParaTeste(async d=>{
    pedidos.push(d);
    if(d.nome==='Ana')return {estado:'rascunho',para:''};
    if(d.nome==='Bruno')return {estado:'rascunho',para:d.destino};
    if(d.nome==='Caio')return {estado:'erro',mensagem:'Falhou'};
    return sessao?{estado:'rascunho',para:'Davi'}:{estado:'parar',mensagem:'Faça login'};
  });
  sessao=false;
  assert.equal((await chamar(operador,'POST','/lotes',{rascunhos:[item('Ana'),item('Bruno','bruno@example.test'),item('Caio'),item('Davi')]})).status,201);
  await iniciarFila();
  let {data}=await chamar(leitor,'GET','/lote');
  assert.deepEqual(data.rascunhos.map(r=>r.estado),['sem_para','pronto','erro','pendente']);
  assert.deepEqual(data.rascunhos.map(r=>r.tem_arquivo),[false,false,true,true]);
  assert.equal(data.aviso,'Faça login');
  assert.equal(pedidos[1].planilha.base64,base64);
  assert.equal((await chamar(operador,'POST','/lotes',{rascunhos:[item('Ana')]})).status,409);

  sessao=true;
  await chamar(operador,'POST','/continuar');
  await iniciarFila();
  ({data}=await chamar(leitor,'GET','/lote'));
  assert.equal(data.rascunhos[3].estado,'pronto');
  assert.equal(data.aviso,null);
  assert.equal((await chamar(operador,'POST',`/rascunhos/${data.rascunhos[1].id}/repetir`)).status,409);
  assert.equal((await chamar(operador,'POST',`/rascunhos/${data.rascunhos[2].id}/repetir`)).status,200);
  await iniciarFila();

  // Reinício do servidor no meio de uma criação: marca para conferência e não repete sozinho.
  await db.query("UPDATE aso_rascunhos SET estado='criando' WHERE id=$1",[data.rascunhos[2].id]);
  const antes=pedidos.length;
  await iniciarFila();
  assert.equal(pedidos.length,antes);
  assert.match((await chamar(leitor,'GET','/lote')).data.rascunhos[2].detalhe,/Interrompido/);

  // Envio: exige permissão própria, recusa assunto de teste, não repete sem confirmação e guarda o incerto.
  const enviar={modo:'enviar',rascunhos:[item('Eva'),item('Igor')]};
  assert.equal((await chamar(operador,'POST','/lotes',enviar)).status,403);
  assert.equal((await chamar(remetente,'POST','/lotes',{modo:'enviar',rascunhos:[{...item('Eva'),assunto:'[TESTE - NÃO ENVIAR] Eva'}]})).status,400);
  definirCriacaoParaTeste(async d=>{pedidos.push(d);return d.nome==='Eva'?{estado:'enviado',para:'eva@example.test'}:{estado:'incerto',para:'igor@example.test'};});
  assert.equal((await chamar(remetente,'POST','/lotes',enviar)).status,201);
  await iniciarFila();
  assert.equal(pedidos.at(-1).modo,'enviar');
  const envio=(await chamar(leitor,'GET','/lote')).data;
  assert.deepEqual(envio.rascunhos.map(r=>[r.estado,r.tem_arquivo]),[['enviado',false],['incerto',false]]);
  assert.equal((await chamar(remetente,'POST',`/rascunhos/${envio.rascunhos[1].id}/repetir`)).status,409);
  const repetido=await chamar(remetente,'POST','/lotes',enviar);
  assert.deepEqual([repetido.status,repetido.data.repetidos],[409,['Eva','Igor']]);
  assert.equal((await chamar(remetente,'POST','/lotes',{...enviar,repetir:true})).status,201);
  await iniciarFila();
  const {data:{rascunhos:[eva]}}=await chamar(leitor,'GET','/lote');
  await db.query("UPDATE aso_rascunhos SET estado='criando' WHERE id=$1",[eva.id]);
  // Um item preso por reinício não pode impedir uma nova fila.
  assert.equal((await chamar(remetente,'POST','/lotes',{...enviar,repetir:true})).status,201);
  await iniciarFila();
  assert.equal((await db.query('SELECT estado FROM aso_rascunhos WHERE id=$1',[eva.id])).rows[0].estado,'incerto');
  const {data:{rascunhos:[eva2]}}=await chamar(leitor,'GET','/lote');
  await db.query("UPDATE aso_rascunhos SET estado='criando' WHERE id=$1",[eva2.id]);
  await iniciarFila();
  assert.equal((await chamar(leitor,'GET','/lote')).data.rascunhos[0].estado,'incerto');

  // O problema de um gerente não para a fila. Vários seguidos, ou a queda do login, param sem perder ninguém.
  const semRemetente={estado:'parar',mensagem:'O endereço do remetente não apareceu.'},vezes={};
  let ruins=['Bia','Dora'];
  definirCriacaoParaTeste(async d=>{
    vezes[d.nome]=(vezes[d.nome]||0)+1;
    if(ruins.includes(d.nome))return semRemetente;
    if(d.nome==='Caio')throw Error('x');
    if(d.nome==='Edu'&&vezes.Edu<3)return {estado:'ocupado',mensagem:'Aguarde o Chromium terminar a operação.'};
    if(d.nome==='Fabio')return {estado:'rascunho',para:'',motivo:'Não enviado: não encontrei um único destinatário.'};
    return {estado:'enviado',para:'x@example.test'};
  },1);
  const nomes=['Abel','Bia','Caio','Dora','Edu','Fabio','Gil'],lista=async()=>(await chamar(leitor,'GET','/lote')).data;
  assert.equal((await chamar(remetente,'POST','/lotes',{modo:'enviar',rascunhos:nomes.map(n=>item(n))})).status,201);
  await iniciarFila();
  let fila=await lista();
  assert.deepEqual(fila.rascunhos.map(r=>r.estado),['enviado','erro','incerto','erro','enviado','sem_para','enviado']);
  assert.equal(fila.aviso,null);
  assert.deepEqual([vezes.Bia,vezes.Caio,vezes.Edu],[2,1,3]);
  ruins=[];
  assert.equal((await chamar(remetente,'POST',`/rascunhos/${fila.rascunhos[1].id}/repetir`)).status,200);
  await iniciarFila();
  assert.equal((await lista()).rascunhos[1].estado,'enviado');
  ruins=['H1','H2','H3','H4'];
  assert.equal((await chamar(remetente,'POST','/lotes',{modo:'enviar',rascunhos:ruins.map(n=>item(n))})).status,201);
  await iniciarFila();
  fila=await lista();
  assert.deepEqual(fila.rascunhos.map(r=>[r.estado,r.tem_arquivo]),Array(4).fill(['pendente',true]));
  assert.equal(fila.aviso,semRemetente.mensagem);
  assert.equal(vezes.H4,undefined);
  await chamar(remetente,'POST','/parar');

  // Retomar os erros de uma vez não mexe em quem já recebeu nem em quem ficou incerto.
  let falhar=true;
  const tentativas=[];
  definirCriacaoParaTeste(async d=>{
    tentativas.push(d.nome);
    if(d.nome==='R2')return {estado:'incerto',para:'x@example.test'};
    return falhar&&d.nome!=='R1'?{estado:'erro',mensagem:'Falhou'}:{estado:'enviado',para:'x@example.test'};
  });
  assert.equal((await chamar(remetente,'POST','/lotes',{modo:'enviar',rascunhos:['R1','R2','R3','R4'].map(n=>item(n))})).status,201);
  await iniciarFila();
  falhar=false;
  assert.equal((await chamar(leitor,'POST','/repetir-erros')).status,403);
  assert.equal((await chamar(remetente,'POST','/repetir-erros')).status,200);
  await iniciarFila();
  assert.deepEqual(tentativas,['R1','R2','R3','R4','R3','R4']);
  assert.deepEqual((await lista()).rascunhos.map(r=>r.estado),['enviado','incerto','enviado','enviado']);
  assert.equal((await chamar(remetente,'POST','/repetir-erros')).status,409);

  // Pausar termina o e-mail atual, guarda o resto e Continuar retoma sem repetir ninguém.
  const enviados=[];
  let soltar,comecou;
  const primeiro=new Promise(r=>{comecou=r;});
  definirCriacaoParaTeste(async d=>{
    enviados.push(d.nome);
    if(d.nome==='P1'){comecou();await new Promise(r=>{soltar=r;});}
    return {estado:'enviado',para:'x@example.test'};
  });
  assert.equal((await chamar(remetente,'POST','/lotes',{modo:'enviar',rascunhos:['P1','P2','P3'].map(n=>item(n))})).status,201);
  await primeiro;
  assert.equal((await chamar(leitor,'POST','/pausar')).status,403);
  assert.match((await chamar(remetente,'POST','/pausar')).data.aviso,/^Pausado por/);
  const atual=iniciarFila();
  soltar();
  await atual;
  fila=await lista();
  assert.deepEqual(fila.rascunhos.map(r=>[r.estado,r.tem_arquivo]),[['enviado',false],['pendente',true],['pendente',true]]);
  assert.equal(fila.trabalhando,false);
  await iniciarFila();
  assert.deepEqual(enviados,['P1']);
  await chamar(remetente,'POST','/continuar');
  await iniciarFila();
  fila=await lista();
  assert.deepEqual(enviados,['P1','P2','P3']);
  assert.deepEqual([fila.aviso,...fila.rascunhos.map(r=>r.estado)],[null,'enviado','enviado','enviado']);
  assert.equal((await chamar(remetente,'POST','/pausar')).data.aviso,null);

  // Busca no SmartVC: só quem pediu recebe as listas, e uma única vez.
  const {definirBuscaParaTeste,aguardarBusca}=await import('../src/modules/asos/busca.js');
  t.after(()=>definirBuscaParaTeste());
  let liberar;
  definirBuscaParaTeste(avancar=>new Promise(r=>{avancar(2);liberar=r;}));
  assert.equal((await chamar(leitor,'POST','/smartvc')).status,403);
  assert.equal((await chamar(operador,'POST','/smartvc')).status,202);
  assert.equal((await chamar(remetente,'POST','/smartvc')).status,409);
  assert.deepEqual((await chamar(operador,'GET','/smartvc')).data,{estado:'buscando',etapa:2});
  const fim=aguardarBusca();
  liberar({estado:'ok',vencidos:{total:1,base64},aVencer:{total:1,base64}});
  await fim;
  assert.deepEqual((await chamar(remetente,'GET','/smartvc')).data,{estado:'livre'});
  assert.equal((await chamar(operador,'GET','/smartvc')).data.listas.vencidos.total,1);
  assert.deepEqual((await chamar(operador,'GET','/smartvc')).data,{estado:'livre'});
  // Login feito em outro computador: só quem configura envia, e nada além de nome e valor segue adiante.
  const {definirSessaoParaTeste}=await import('../src/modules/asos/busca.js');
  t.after(()=>definirSessaoParaTeste());
  const itens=[{name:'refreshToken',value:'segredo',extra:1},{name:'auth',value:'x'}],recebidos=[];
  assert.match((await chamar(operador,'POST','/smartvc/sessao',{itens})).data.mensagem,/navegador compartilhado/);
  definirSessaoParaTeste(async i=>{recebidos.push(i);return {estado:'ok'};});
  assert.equal((await chamar(remetente,'POST','/smartvc/sessao',{itens})).status,403);
  for(const ruim of [undefined,[],[{name:'auth',value:'x'}],[{name:'refreshToken',value:1}],[{name:'refreshToken',value:'x'.repeat(20001)}]])
    assert.equal((await chamar(operador,'POST','/smartvc/sessao',{itens:ruim})).status,400);
  assert.deepEqual((await chamar(operador,'POST','/smartvc/sessao',{itens})).data,{estado:'ok'});
  assert.deepEqual(recebidos,[[{name:'refreshToken',value:'segredo'},{name:'auth',value:'x'}]]);
  definirSessaoParaTeste(async()=>({estado:'erro',mensagem:'não aceitou'}));
  assert.equal((await chamar(operador,'POST','/smartvc/sessao',{itens})).status,409);
  definirBuscaParaTeste(async()=>{throw Error('x');});
  await chamar(operador,'POST','/smartvc');await aguardarBusca();
  assert.match((await chamar(operador,'GET','/smartvc')).data.mensagem,/interrompida/);
});

test('sugestão do Para só é aceita quando há uma única pessoa com o nome',()=>{
  assert.equal(escolherSugestao('Ana de Souza',['Bruno Lima','ANA SOUZA (São Paulo) ana@x.test']),1);
  assert.equal(escolherSugestao('José Lima',['Jose Lima','José Lima Filho']),-2);
  assert.equal(escolherSugestao('Ana Souza',['Ana Lima']),-1);
});

const executavel=process.env.TEST_OUTLOOK_CHROMIUM;
test('menu do SmartVC que perde um clique é aberto de novo',{skip:!executavel},async()=>{
  const {abrirAsos}=await import('../src/modules/asos/smartvc-navegador.js');
  const browser=await puppeteer.launch({headless:true,executablePath:executavel,args:['--no-sandbox']});
  try{
    const page=await browser.newPage();
    let abre=2,cargas=0;
    await page.setRequestInterception(true);
    page.on('request',r=>{
      if(r.isNavigationRequest())cargas++;
      r.respond({status:200,contentType:'text/html; charset=utf-8',body:`<button>Módulo</button><button>Saúde Ocupacional</button>
        <button onclick="if(${cargas>=abre})v.hidden=false">ASOs</button><button id="v" hidden>Vencidos</button>`});
    });
    await page.goto('https://cliente.smartvc.com.br/');
    await abrirAsos(page,{tempo:500});
    assert.equal(cargas,2);
    abre=99;
    await page.goto('https://cliente.smartvc.com.br/');
    await assert.rejects(abrirAsos(page,{tentativas:2,tempo:500}),{code:'SMARTVC',message:/menu de ASOs/});
  }finally{await browser.close();}
});
test('login do SmartVC feito em outro computador entra no navegador e, se recusado, mantém o anterior',{skip:!executavel},async()=>{
  const {entrarComSessao}=await import('../src/modules/asos/smartvc-navegador.js');
  const browser=await puppeteer.launch({headless:true,executablePath:executavel,args:['--no-sandbox']});
  try{
    const page=await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request',r=>r.respond({status:200,contentType:'text/html; charset=utf-8',body:`<div id="a"></div><script>
      a.innerHTML=(localStorage.refreshToken||'').startsWith('boa')?'<button>Módulo</button>':'<input type="password">';</script>`}));
    const guardado=()=>page.evaluate(()=>({...localStorage}));
    await entrarComSessao(page,[{name:'refreshToken',value:'boa1'},{name:'tenant',value:'t'}]);
    assert.deepEqual(await guardado(),{refreshToken:'boa1',tenant:'t'});
    await entrarComSessao(page,[{name:'refreshToken',value:'boa2'}]);
    assert.deepEqual(await guardado(),{refreshToken:'boa2'});
    await assert.rejects(entrarComSessao(page,[{name:'refreshToken',value:'vencida'}],{tempo:1500}),{code:'LOGIN_SMARTVC'});
    assert.deepEqual(await guardado(),{refreshToken:'boa2'});
  }finally{await browser.close();}
});
test('Chromium local salva o rascunho sem clicar em Enviar e só envia com destinatário comprovado',{skip:!executavel},async()=>{
  const browser=await puppeteer.launch({headless:true,executablePath:executavel,args:['--no-sandbox']});
  const remetente='ssma@example.test';
  try{
    const page=await browser.newPage();
    let pessoas=['Ana de Souza ana@example.test'],salva=true,chip='',avisa=true,gravaCorpo=true;
    await page.setRequestInterception(true);
    page.on('request',r=>{
      if(new URL(r.url()).origin!=='https://outlook.office.com')return r.abort();
      const body=r.url().includes('compose')?`<div><button onclick="document.title='Clicou';if(${avisa})retorno.textContent='Mensagem enviada'">Enviar</button><span id="retorno" role="alert"></span><button aria-label="De: ${remetente}">De: ${remetente}</button>
        <div><span id="chip">${r.url().includes('to=ana')?chip:''}</span><div contenteditable="true" aria-label="Para" id="para" style="min-height:20px"></div></div><div id="lista"></div><input aria-label="Assunto" value="Teste">
        <div contenteditable="true" aria-label="Corpo da mensagem">Assinatura da conta</div>
        <input type="file" hidden onchange="arquivo.textContent=this.files[0].name;tipo=this.files[0].type;if(${salva})estado.textContent='Rascunho guardado às 10:00'">
        <span id="arquivo"></span><span id="estado"></span></div><script>var tipo;document.addEventListener('keydown',e=>{if(e.ctrlKey&&e.key==='s'){e.preventDefault();
        fetch('/owa/0/service.svc?action=UpdateItem',{method:'POST',body:JSON.stringify({corpo:${gravaCorpo}?document.querySelector('[aria-label="Corpo da mensagem"]').innerText:''})});}});const c='${chip}';const p=${JSON.stringify(pessoas)};
        para.addEventListener('input',()=>{lista.innerHTML='';if(para.innerText.trim())p.forEach(n=>{const o=document.createElement('div');o.setAttribute('role','option');o.textContent=n;
        o.onclick=()=>{para.dataset.escolhido=n;if(c){para.textContent='';document.getElementById('chip').textContent=c;}lista.innerHTML='';};lista.append(o);});});</script>`:
        `<main>Caixa</main><button id="O365_MainLink_Me">Conta</button><span id="mectrl_currentAccount_secondary">${remetente}</span>`;
      r.respond({status:200,contentType:'text/html; charset=utf-8',body});
    });
    const dados={remetente,destino:'',nome:'Ana de Souza',assunto:'Teste',texto:'Olá, Ana 🔴\n\nSegue.\n',planilha:{nome:'ASOs - Ana de Souza.xlsx',base64}};
    const opcoes={intervalo:60};
    assert.deepEqual(await criarRascunho(page,dados,opcoes),{estado:'rascunho',para:pessoas[0]});
    assert.equal(await page.$eval('#para',e=>e.dataset.escolhido),pessoas[0]);
    assert.equal(await page.$eval('#arquivo',e=>e.textContent),dados.planilha.nome);
    assert.match(await page.evaluate('tipo'),/spreadsheetml/);
    const corpo=await page.$eval('[aria-label="Corpo da mensagem"]',e=>e.innerText);
    assert.match(corpo,/^Olá, Ana 🔴\s+Segue\.\s+Assinatura da conta/);
    assert.notEqual(await page.title(),'Clicou');
    // O Outlook mostra "Rascunho guardado" mesmo sem ter gravado o texto.
    gravaCorpo=false;
    await assert.rejects(criarRascunho(page,dados,opcoes),{code:'RASCUNHO',message:/Texto/});
    gravaCorpo=true;
    pessoas=['Ana de Souza','Ana de Souza Lima'];
    assert.equal((await criarRascunho(page,dados,opcoes)).para,'');
    assert.equal(await page.$eval('#para',e=>e.innerText.trim()),'');
    assert.equal((await criarRascunho(page,{...dados,destino:'ana@example.test'},opcoes)).para,'ana@example.test');
    assert.notEqual(await page.title(),'Clicou');
    // Envio: só com um destinatário comprovado no campo Para.
    const envio={...dados,modo:'enviar'};
    assert.match((await criarRascunho(page,envio,opcoes)).motivo,/único destinatário/);
    pessoas=['Ana de Souza ana@fora.test'];
    assert.match((await criarRascunho(page,envio,opcoes)).motivo,/outro domínio/);
    pessoas=['Ana de Souza ana@example.test'];chip='outra@example.test';
    assert.match((await criarRascunho(page,envio,opcoes)).motivo,/não confirmou destinatário/);
    assert.notEqual(await page.title(),'Clicou');
    chip='ana@example.test';
    assert.deepEqual(await criarRascunho(page,envio,opcoes),{estado:'enviado',para:'ana@example.test'});
    assert.equal(await page.title(),'Clicou');
    avisa=false;
    assert.equal((await criarRascunho(page,{...envio,destino:'ana@example.test'},{intervalo:60})).estado,'incerto');
    await assert.rejects(criarRascunho(page,{...dados,planilha:{...dados.planilha,base64:'x'}},opcoes),{code:'ANEXO'});
  }finally{await browser.close();}
});
