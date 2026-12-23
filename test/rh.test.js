import test from 'node:test';
import assert from 'node:assert/strict';
import {setupDatabase} from './database.js';
import pool from '../src/config/db.js';
import {importar,normalizar} from '../src/modules/rh/portal.js';
import {formulario,validar,permanencia} from '../src/modules/rh/entrevista.js';
const exemplo={DS_ID:9001,RA_FILIAL:'02',RA_MAT:'000123',RA_NOME:'Exemplo da Silva',RA_CPF:'00000000000',RA_SALARIO:12345,
  DS_CR:'01234 ',CTT_DESC01:'Unidade exemplo',CTT_XNDIRE:'Diretoria A',CTT_XNGERE:'Gerência A',RA_ADMISSA:'20240101',
  RJ_DESC:'VIGILANTE',DS_ID_PROCESSO_RESCISAO:4,TR_DESCRICAO:'PEDIDO DE DEMISSÃO',DS_ULTIMO_DIA_TRABALHO_EFETIVO:'20240312',DS_ULT_DIA_TRAB:'20240314'};
test('RH • intervalo de experiência, campos sensíveis e ramificação da dispensa',()=>{
  const [p]=normalizar([exemplo]);
  assert.equal(p.ultimo,'2024-03-12');
  assert.equal(p.dados.tempo,'Até 3 meses');
  assert.equal(permanencia('2024-01-31','2024-05-01'),'Até 1 ano');
  assert.equal(permanencia('2020-01-01','2023-01-02'),'Acima de 3 anos');
  assert.doesNotMatch(JSON.stringify(p),/00000000000|12345|SALARIO|CPF/);
  assert.throws(()=>normalizar([exemplo,exemplo]),/mesma MRH/);
  const form=formulario(p.dados);
  const resp=Object.fromEntries(form.perguntas.map(q=>[q.id,q.opcoes?.[0]||'']));
  assert.throws(()=>validar(p.dados,{...resp,esclarecido:''}),/esclarecido/);
  assert.equal(validar(p.dados,{...resp,...form.iniciais}).esclarecido,undefined);
});
test('RH • acesso explícito, importação, QR, convite único, respostas e indicadores',async t=>{
  process.env.NODE_ENV='test';process.env.JWT_SECRET='chave-somente-para-teste-1234567890123456';
  const db=await setupDatabase();
  const {default:app}=await import('../src/app.js');
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{server.close();await db.close();});
  let token='',chave='';
  async function api(status,path,body,method=body?'POST':'GET'){
    const headers={};
    if(path.startsWith('/rh')&&token)headers.Authorization='Bearer '+token;
    if(chave)headers['X-Entrevista']=chave;
    if(body&&!(body instanceof FormData)){headers['Content-Type']='application/json';body=JSON.stringify(body);}
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api'+path,{method,headers,body});
    const data=await r.text();
    assert.equal(r.status,status,path+' '+data.slice(0,120));
    return data?JSON.parse(data):null;
  }
  await api(401,'/rh');
  const cred={nome:'Administrador fictício',email:'rh@example.test',senha:'Senha-ficticia-789'};
  await api(202,'/auth/register',cred);
  await db.query("UPDATE platform_users SET ativo=true,role='admin' WHERE email=$1",[cred.email]);
  token=(await api(200,'/auth/login',cred)).token;
  await api(403,'/rh');
  await api(403,'/rh/sincronizar',{});
  const permitir=features=>db.query('UPDATE platform_users SET permissions=$1 WHERE email=$2',[JSON.stringify({rh:features}),cred.email]);
  const todas=['view','sincronizar','operar','respostas'];
  await permitir(todas);
  await api(400,'/rh/sincronizar',{de:'2024-02-30',ate:'2024-03-01'});
  await api(404,'/rh/importar',{});
  const {rows:[usuario]}=await db.query('SELECT id FROM platform_users WHERE email=$1',[cred.email]);
  const enviar=registros=>importar(pool,registros,usuario.id,'Servidor');
  const lote=[exemplo,{...exemplo,DS_ID:9002,DS_ULTIMO_DIA_TRABALHO_EFETIVO:'20990101'},
    {...exemplo,DS_ID:9003,DS_ID_PROCESSO_RESCISAO:13}];
  assert.equal((await enviar(lote)).bloqueadas,1);
  await assert.rejects(enviar([{...exemplo,RA_MAT:'nova'}]),/mudou/);
  assert.equal((await api(200,'/rh?busca=Exemplo&cr=01234&de=2024-01-01&ate=2024-12-31')).total,1);
  await api(409,'/rh/9002/convite',{});
  await api(409,'/rh/9003/convite',{});
  const url='/rh/9001/convite';
  const convite=await api(200,url,{});
  assert.match(convite.qr,/^data:image\/png;base64,/);
  assert.equal((await api(200,url,{})).link,convite.link);
  chave=convite.link.split('#')[1];
  await api(204,url,{chave},'DELETE');
  await api(410,'/entrevista');
  chave=(await api(200,url,{})).link.split('#')[1];
  const form=await api(200,'/entrevista');
  assert.equal(form.primeiroNome,'Exemplo');
  assert.doesNotMatch(JSON.stringify(form),/da Silva|000123|00000000000|Gerência A/);
  await api(400,'/entrevista',{respostas:{}});
  const respostas={...Object.fromEntries(form.perguntas.map(q=>[q.id,q.opcoes?.[0]||''])),...form.iniciais,comentario:'Teste de comentário'};
  const geral=await api(200,'/rh/qr-geral');
  assert.equal(new URL(geral.link).pathname,'/entrevista-desligamento');
  assert.equal(new URL(geral.link).hash,'');
  assert.match(geral.qr,/^data:image\/png;base64,/);
  const identificar='/entrevista/identificar',pessoa={nome:'  Éxemplo   DA silva '};
  const falha=await api(404,identificar,{...pessoa,nome:'Exemplo'});
  assert.deepEqual(await api(404,identificar,{nome:'Exemplo da Silva Jr'}),falha);
  const acesso=await api(200,identificar,pessoa);
  assert.equal(acesso.form.iniciais.funcao,'VIGILANTE');
  assert.doesNotMatch(JSON.stringify(acesso),/000123|RA_CPF|RA_SALARIO|da Silva/);
  assert.notEqual(acesso.chave,chave);
  const individual=chave;
  chave=acesso.chave;
  await api(200,'/entrevista');
  await api(204,'/entrevista',{respostas});
  await api(410,'/entrevista',{respostas});
  await api(409,url,{});
  await enviar(lote);
  const painel=await api(200,'/rh');
  assert.deepEqual(painel.resumo,{total:2,feitas:1,pendentes:0,futuras:1});
  assert.equal(painel.indicadores.find(q=>q.k==='motivo').itens[0][1],1);
  assert.doesNotMatch(JSON.stringify(painel),/Teste de comentário/);
  assert.ok((await api(200,'/rh/9001/respostas')).some(q=>q.valor==='Teste de comentário'));
  chave=individual;
  await api(410,'/entrevista');
  assert.deepEqual(await api(404,identificar,pessoa),falha);
  chave='';
  await enviar([{...exemplo,DS_ID:9101},{...exemplo,DS_ID:9102,RA_NOME:'ÉXEMPLO DA SILVA',RA_MAT:'000999',DS_CR:'9988',RJ_DESC:'PORTEIRO'}]);
  const selecao=await api(200,identificar,pessoa);
  assert.deepEqual(Object.keys(selecao),['opcoes']);
  assert.equal(selecao.opcoes.length,2);
  const opcao=selecao.opcoes.find(o=>o.matricula==='000999');
  assert.deepEqual(Object.keys(opcao).sort(),['cr','escolha','funcao','matricula','nome']);
  assert.equal(opcao.cr,'9988');
  assert.equal(opcao.funcao,'PORTEIRO');
  assert.equal(opcao.nome,'ÉXEMPLO DA SILVA');
  assert.deepEqual(await api(404,identificar,{...pessoa,escolha:'9102'}),falha);
  const selecaoValida={...pessoa,escolha:opcao.escolha};
  const selecionada=await api(200,identificar,selecaoValida);
  assert.equal(selecionada.form.iniciais.funcao,'PORTEIRO');
  assert.equal((await db.query('SELECT mrh FROM rh_entrevistas WHERE acesso_geral=$1',[selecionada.chave])).rows[0].mrh,'9102');
  await enviar([{...exemplo,DS_ID:9102,RA_MAT:'000999',DS_ID_PROCESSO_RESCISAO:13}]);
  assert.deepEqual(await api(404,identificar,selecaoValida),falha);
  chave=(await api(200,identificar,pessoa)).chave;
  await db.query("UPDATE rh_entrevistas SET expira_geral=now()-interval '1 minute' WHERE mrh='9101'");
  await api(410,'/entrevista');
  for(let n=0;n<3;n++)await api(404,identificar,{});
  await api(429,identificar,pessoa);
  await permitir(['view']);
  await api(403,'/rh/qr-geral');
  assert.deepEqual((await api(200,'/rh')).indicadores,[]);
  await api(403,'/rh/9001/respostas');
  await api(403,url,{});
  await api(403,'/rh/sincronizar',{});
});
test('RH • servidor consulta por período, isola credenciais e fecha a sessão',async t=>{
  const {sincronizarPortal}=await import('../src/modules/rh/servidor.js');
  const periodo={de:'2026-01-01',ate:'2026-01-31'};
  const env=process.env;
  process.env={...env,RH_PORTAL_USUARIO:'teste',RH_PORTAL_SENHA:'fictícia'};
  t.after(()=>{process.env=env;});
  let fechou=false;
  const pagina={goto:async()=>{},waitForSelector:async()=>{},url:()=> 'https://portal.gpssa.com.br/GPS/Login.aspx',
    type:async()=>{},click:async()=>{},waitForFunction:async()=>{},
    frames:()=>[],on(){},off(){},waitForNetworkIdle:async()=>{},evaluate:async(fn,args)=>{
      assert.deepEqual([args.de,args.ate,args.page],['20260101','20260131',1]);
      return {data:[exemplo],total:1};
    }};
  const resultado=await sincronizarPortal(periodo,async opts=>{
    assert.equal(opts.env.RH_PORTAL_SENHA,undefined);
    return {newPage:async()=>pagina,close:async()=>{fechou=true;}};
  });
  assert.deepEqual(resultado,[exemplo]);
  assert.ok(fechou);
  await assert.rejects(sincronizarPortal(periodo),/Aguarde/);
});

test('RH • paginação e falhas do Portal sem expor o conteúdo da resposta',async t=>{
  const {consultar}=await import('../src/modules/rh/servidor.js');
  const periodo={de:'20260101',ate:'20260131'};
  const orig=globalThis.location;
  globalThis.location={origin:'https://portal.gpssa.com.br'};
  t.after(()=>{if(orig)globalThis.location=orig;else delete globalThis.location;});
  let paginas=[];
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url.searchParams.get('DataDe'),periodo.de);
    const item=paginas[Number(url.searchParams.get('page'))-1];
    return item instanceof Response?item:Response.json(item);
  });
  const executar=()=>consultar({evaluate:async(fn,args)=>fn(args)},periodo);
  const um={data:[exemplo],total:2};
  paginas=[um,{d:JSON.stringify({data:[{...exemplo,DS_ID:9002}],total:2})}];
  const dados=await executar();
  assert.equal(dados.length,2);
  assert.doesNotMatch(JSON.stringify(dados),/CPF|SALARIO/);
  const lote=Array.from({length:14},(_,i)=>({...exemplo,DS_ID:9100+i}));
  const zero={data:lote,total:0};
  paginas=[zero,{data:[],total:0}];
  assert.equal((await executar()).length,14);
  paginas=[zero,zero];
  assert.equal((await executar()).length,14);
  paginas=[zero,{data:[exemplo],total:'0'},{data:[],total:0}];
  assert.equal((await executar()).length,15);
  paginas=[{...zero,totalCount:14}];
  assert.equal((await executar()).length,14);
  paginas=[{data:[],total:0}];
  assert.deepEqual(await executar(),[]);
  paginas=[zero,{data:[lote[0],exemplo],total:0}];
  await assert.rejects(executar(),/repetiu/);
  paginas=[um,{data:[],total:0}];
  await assert.rejects(executar(),/informou 2/);
  for(const [ultima,regex] of [[um,/repetiu/],[{data:[]},/informou 2/],[new Response('privado',{status:403}),/HTTP 403/],
    [new Response('<html>privado<\/html>'),/HTML/],[new Response('privado'),/JSON/],[{success:false},/recusou/]]){
    paginas=[um,ultima];
    await assert.rejects(executar(),e=>e.statusRh===502&&/página 2/.test(e.message)&&regex.test(e.message)&&!e.message.includes('privado'));
  }
});
