import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setupDatabase } from './database.js';
import { hasPermission,validPermissions } from '../src/platform/catalog.js';
process.env.JWT_SECRET='test-only-secret-do-not-use-in-production-123456';
const db=await setupDatabase();
await db.exec(await readFile(new URL('../dev/schema.sql',import.meta.url),'utf8'));
const {default:app}=await import('../src/app.js');
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}/api`;
const request=async(path,{token,method='GET',body}={})=>{
  const response=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{ }),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=text;}return {status:response.status,data};
};
const credentials={nome:'Administradora de Testes',email:'admin@example.test',senha:'Testing-account-123'};
let adminToken,readerToken,userId,adminId;
test.after(async()=>{await new Promise(r=>server.close(r));await db.close();});
test('catalog rejects unknown grants and requires application access',()=>{
  assert.equal(Boolean(hasPermission({permissions:{rondas:['export']}},'rondas','export')),false);
  assert.equal(validPermissions({rondas:['export']}),false);assert.equal(validPermissions({inventado:['view']}),false);
  assert.equal(validPermissions({radar360:['view','contracts']}),true);
});
test('migration is repeatable without destroying data',async()=>{
  await db.exec(await readFile(new URL('../migrations/001-platform.sql',import.meta.url),'utf8'));
  assert.equal((await db.query('SELECT count(*) FROM platform_events')).rows[0].count,1);
});
test('registration cannot self-approve or become admin',async()=>{
  const result=await request('/auth/register',{method:'POST',body:{...credentials,role:'admin',ativo:true,permissions:{radar360:['view']}}});assert.equal(result.status,202);
  const user=(await db.query('SELECT * FROM platform_users WHERE email=$1',[credentials.email])).rows[0];
  assert.equal(user.role,'user');assert.equal(user.ativo,false);assert.deepEqual(user.permissions,{});adminId=user.id;
  assert.equal((await request('/auth/login',{method:'POST',body:credentials})).status,401);
});
test('central login starts a revocable session and returns no hash',async()=>{
  await db.query("UPDATE platform_users SET ativo=true,role='admin' WHERE id=$1",[adminId]);
  const result=await request('/auth/login',{method:'POST',body:credentials});assert.equal(result.status,200);assert.ok(result.data.token);assert.equal(result.data.usuario.senha_hash,undefined);adminToken=result.data.token;
  const me=await request('/auth/me',{token:adminToken});assert.equal(me.data.usuario.role,'admin');assert.deepEqual(me.data.applications.map(app=>app.id).sort(),['asos','automacoes','eventos','radar360','regulatorio','rh','rondas','seguranca']);
});
test('login persistente dura 30 dias, respeita logout e mantém a opção curta',async()=>{
  for(const [lembrar,horas] of [[true,720],[false,8]]){
    const {data:{token}}=await request('/auth/login',{method:'POST',body:{...credentials,lembrar}});
    const {jti,iat,exp}=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));
    assert.equal(exp-iat,horas*3600);
    const {rows:[sessao]}=await db.query('SELECT expires_at FROM platform_sessions WHERE id=$1',[jti]);
    assert.ok(Math.abs(+new Date(sessao.expires_at)-exp*1000)<5000);
    assert.equal((await request('/auth/logout',{method:'POST',token})).status,204);
    assert.equal((await request('/auth/me',{token})).status,401);
  }
});
test('unauthenticated requests cannot read, mutate, export or open legacy uploads',async()=>{
  for(const path of ['/rondas','/contracts','/admin/users','/eventos/export/csv'])assert.equal((await request(path)).status,401,path);
  assert.equal((await request('/eventos/presencas',{method:'POST',body:{acao:'listar'}})).status,401);
  const raw=await fetch(base.replace('/api','')+'/uploads/action-plans/test.pdf');assert.equal(raw.status,404);
});
test('teste real de mensagens exige administrador e inicialização local explícita',async()=>{
  const path='/regulatorio/avisos-whatsapp/testar';
  const post={method:'POST',body:{}};
  assert.equal((await request(path,post)).status,401);
  assert.equal((await request(path,{...post,token:adminToken})).status,404);
});
test('qualquer administrador pode configurar o Outlook independentemente do e-mail',async()=>{
  const path='/regulatorio/outlook-web';
  const post={method:'POST',body:{}};
  const anterior=process.env.NC_OUTLOOK_OPERATOR_EMAIL;
  const ativo=process.env.NC_OUTLOOK_WEB;
  try{
    process.env.NC_OUTLOOK_WEB='true';
    process.env.NC_OUTLOOK_OPERATOR_EMAIL='outro@example.test';
    assert.equal((await request(path+'/conectar',post)).status,401);
    assert.equal((await request(path+'/admin',{token:adminToken})).status,200);
    assert.deepEqual((await request(path,{token:adminToken})).data,{ativo:true});
    process.env.NC_OUTLOOK_OPERATOR_EMAIL=credentials.email;
    assert.equal((await request(path+'/admin',{token:adminToken})).data.estado,'desconectado');
  }finally{
    if(anterior===undefined)delete process.env.NC_OUTLOOK_OPERATOR_EMAIL;
    else process.env.NC_OUTLOOK_OPERATOR_EMAIL=anterior;
    if(ativo===undefined)delete process.env.NC_OUTLOOK_WEB;
    else process.env.NC_OUTLOOK_WEB=ativo;
  }
});
test('a single audit link accepts evidence per NC and cannot open another audit',async()=>{
  const auditoria=randomUUID(), outra=randomUUID(), nc=randomUUID(), segunda=randomUUID(), fora=randomUUID();
  await db.query("INSERT INTO reg_auditoria VALUES($1,42,'CR Teste',$2)",[auditoria,'{"colaborador":"Vigilante Teste"}']);
  for(const [id,audit] of [[nc,auditoria],[segunda,auditoria],[fora,outra]]){
    await db.query("INSERT INTO reg_nc(id,auditoria,pergunta_id,numero,pergunta,origem) VALUES($1,$2,$3,42,'Questão','{}')",
      [id,audit,randomUUID()]);
  }
  const path='/regulatorio/auditorias/'+auditoria+'/link';
  const body={pedido:randomUUID()};
  assert.equal((await request(path,{method:'POST',body})).status,401);
  const link=await request(path,{method:'POST',token:adminToken,body});
  assert.equal(link.status,200,JSON.stringify(link.data));
  assert.equal((await request(path,{method:'POST',token:adminToken,body})).status,409);
  const token=new URL(link.data.url).hash.slice(1);
  const endpoint=base+'/tratativas-operacao';
  const headers={'X-NC-Link':token};
  const auditoriaPublica=await (await fetch(endpoint,{headers})).json();
  assert.equal(auditoriaPublica.vigilante,'Vigilante Teste');
  assert.deepEqual(auditoriaPublica.itens.map(item=>item.id).sort(),[nc,segunda].sort());
  assert.equal(auditoriaPublica.itens[0].origem,undefined);
  const submit=(id,tipo='pdf')=>{
    const form=new FormData();
    form.set('operador','Operadora de Teste');form.set('nota','Correção aplicada');form.set('versao','1');
    form.set('arquivo',new Blob([tipo==='pdf'?'%PDF-1.7':'inválido']),'evidencia.pdf');
    return fetch(endpoint+'/'+id,{method:'POST',headers,body:form});
  };
  assert.equal((await submit(fora)).status,409);
  assert.equal((await submit(nc,'inválido')).status,400);
  const registro=await submit(nc);
  assert.equal(registro.status,204,await registro.text());
  assert.equal((await submit(nc)).status,409);
  const {rows}=await db.query("SELECT n.estado,a.operador,e.detalhe FROM reg_nc n JOIN reg_nc_anexo a ON a.nc=n.id JOIN reg_nc_evento e ON e.nc=n.id WHERE n.id=$1",[nc]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].estado,'Tratada');
  assert.equal(rows[0].operador,'Operadora de Teste');
  assert.equal(rows[0].detalhe.operador,'Operadora de Teste');
  assert.equal((await db.query('SELECT estado FROM reg_nc WHERE id=$1',[segunda])).rows[0].estado,'Aberta');
  await db.query("UPDATE reg_auditoria_link SET expira_em=now()-interval '1 s' WHERE id=$1",[body.pedido]);
  assert.equal((await fetch(endpoint,{headers})).status,410);
  await db.query('DELETE FROM reg_auditoria_link WHERE id=$1',[body.pedido]);
  await db.query('DELETE FROM reg_nc_anexo WHERE nc=$1',[nc]);
  await db.query('DELETE FROM reg_nc_evento WHERE nc=$1',[nc]);
  await db.query('DELETE FROM reg_nc WHERE id=ANY($1::uuid[])',[[nc,segunda,fora]]);
  await db.query('DELETE FROM reg_auditoria WHERE auditoria=$1',[auditoria]);
});
test('new users have no applications and cannot administer accounts',async()=>{
  await request('/auth/register',{method:'POST',body:{...credentials,nome:'Leitor Teste',email:'reader@example.test'}});
  userId=(await db.query("SELECT id FROM platform_users WHERE email='reader@example.test'")).rows[0].id;
  await db.query('UPDATE platform_users SET ativo=true WHERE id=$1',[userId]);
  readerToken=(await request('/auth/login',{method:'POST',body:{...credentials,email:'reader@example.test'}})).data.token;
  assert.equal((await request('/admin/users',{token:readerToken})).status,403);
  assert.equal((await request('/contracts',{token:readerToken})).status,403);
  assert.equal((await request('/admin/users/'+userId,{method:'PATCH',token:readerToken,body:{ativo:true}})).status,403);
  assert.equal((await request('/regulatorio/outlook-web/admin',{token:readerToken})).status,403);
  for(const rota of ['conectar','verificar','parear','finalizar','diagnosticar','testar']){
    assert.equal((await request('/regulatorio/outlook-web/'+rota,{method:'POST',token:readerToken,body:{}})).status,403);
  }
  assert.equal((await request('/rondas',{token:readerToken})).status,403);
});
test('admin grants are applied immediately and recorded in audit',async()=>{
  const result=await request(`/admin/users/${userId}`,{token:adminToken,method:'PATCH',body:{role:'user',ativo:true,cr:null,permissions:{eventos:['view']}}});assert.equal(result.status,200);
  assert.equal((await request('/eventos/presencas',{token:readerToken,method:'POST',body:{acao:'listar'}})).status,200);
  assert.equal((await request('/eventos/presencas',{token:readerToken,method:'POST',body:{acao:'adicionarConvidado',name:'Teste'}})).status,403);
  assert.equal((await request('/eventos/export/csv',{token:readerToken})).status,403);
  const audit=await request('/admin/audit',{token:adminToken});assert.equal(audit.data[0].action,'user.access.updated');
});
test('event mutations persist and failed operations rollback',async()=>{
  const added=await request('/eventos/presencas',{token:adminToken,method:'POST',body:{acao:'adicionarConvidado',name:'Visitante Teste',group:'interno',detail:'Qualidade'}});assert.equal(added.status,201,JSON.stringify(added));
  let state=(await request('/eventos/presencas',{token:readerToken,method:'POST',body:{acao:'listar'}})).data.data;
  assert.equal(state.guests.length,1);const guest=state.guests[0];
  const check=await request('/eventos/presencas',{token:adminToken,method:'POST',body:{acao:'definirPresenca',id:guest.id,presente:true}});assert.equal(check.status,200,JSON.stringify(check));
  const invalid=await request('/eventos/presencas',{token:adminToken,method:'POST',body:{acao:'definirPresenca',id:randomUUID(),presente:true}});assert.equal(invalid.status,404);
  state=(await request('/eventos/presencas',{token:readerToken,method:'POST',body:{acao:'listar'}})).data.data;
  assert.ok(state.guests[0].arrivedAt);assert.equal(state.history,undefined);
  assert.equal((await request('/eventos/export/csv',{token:adminToken})).status,200);
});
test('Rondas requires a CR even for admins, and rejects grants without one',async()=>{
  assert.equal((await request('/rondas',{token:adminToken})).status,403);
  assert.equal((await request(`/admin/users/${userId}`,{token:adminToken,method:'PATCH',body:{role:'user',ativo:true,cr:null,permissions:{rondas:['view']}}})).status,400);
});
test('Rondas applies the same CR grants to the list and CSV and revokes immediately', async () => {
  const grant = crs => request(`/admin/users/${userId}`, {
    token: adminToken, method: 'PATCH',
    body: {role:'user', ativo:true, crs, permissions:{rondas:['view','export']}}
  });
  await db.exec(`INSERT INTO corp_rondas(tarefa_numero,cr,nome_roteiro,nome_guarda) VALUES
    (101,'00101','Ronda A','Guarda A'), (102,'00102','Ronda B','Guarda B'),
    (103,'00103','Ronda C','Guarda C')`);
  assert.equal((await grant(['00101','todos'])).status,400);
  const saved = await grant(['00101','00102','00102']);
  assert.equal(saved.status,200);
  assert.deepEqual(saved.data.crs,['00101','00102']);
  const list = await request('/rondas?cr=00103',{token:readerToken});
  assert.equal(list.status,200);
  assert.deepEqual(list.data.map(row => row.cr).sort(),['00101','00102']);
  const csv = await request('/rondas/export/csv',{token:readerToken});
  assert.equal(csv.status,200);
  assert.match(csv.data,/Ronda A/);
  assert.match(csv.data,/Ronda B/);
  assert.doesNotMatch(csv.data,/Ronda C/);
  assert.equal((await grant(['00102'])).status,200);
  assert.deepEqual((await request('/rondas',{token:readerToken})).data.map(row=>row.cr),['00102']);
});
test('read-only Radar rejects mutations before accessing legacy tables',async()=>{
  await request(`/admin/users/${userId}`,{token:adminToken,method:'PATCH',body:{role:'user',ativo:true,cr:null,permissions:{radar360:['view']}}});
  for(const path of ['/contracts','/visits','/tracking','/actions','/punctual-actions']){
    assert.equal((await request(path,{token:readerToken,method:'POST',body:{}})).status,403,path);
  }
});
test('admin cannot remove their own access',async()=>{
  assert.equal((await request(`/admin/users/${adminId}`,{token:adminToken,method:'PATCH',body:{role:'user',ativo:false,cr:null,permissions:{}}})).status,400);
});
test('deactivation immediately revokes an existing token',async()=>{
  await request(`/admin/users/${userId}`,{token:adminToken,method:'PATCH',body:{role:'user',ativo:false,cr:null,permissions:{}}});
  assert.equal((await request('/auth/me',{token:readerToken})).status,401);
});
test('removed routes cannot execute MRH or old public event actions',async()=>{
  for(const path of ['/mrhsabertas','/mrhsdocumentacao','/candidatos','/emae','/rondas/login','/melhorias'])assert.equal((await request(path,{token:adminToken})).status,404,path);
});
test('logout revokes server session',async()=>{
  assert.equal((await request('/auth/logout',{token:adminToken,method:'POST'})).status,204);
  assert.equal((await request('/auth/me',{token:adminToken})).status,401);
});
test('retained Radar CRUD and attachments work under central authentication',async()=>{
 const token=(await request('/auth/login',{method:'POST',body:credentials})).data.token;
 const contract=await request('/contracts',{token,method:'POST',body:{contract:'TEST-001',client:'Cliente de teste',business_partner:'BP de teste',headcount:10}});
 assert.equal(contract.status,201,JSON.stringify(contract));const id=contract.data.id;
 const visit=await request('/visits',{token,method:'POST',body:{contract_id:id,visit_date:'2026-11-24',employees_approached:5,root_cause:['Comunicação']}});
 assert.equal(visit.status,201,JSON.stringify(visit));
 const tracking=await request('/tracking',{token,method:'POST',body:{contract_id:id,reference_month:'2026-11',headcount:10,turnover:2}});
 assert.equal(tracking.status,201,JSON.stringify(tracking));
 const action=await request('/actions',{token,method:'POST',body:{contract_id:id,description:'Plano de teste'}});
 assert.equal(action.status,201,JSON.stringify(action));
 const punctual=await request('/punctual-actions',{token,method:'POST',body:{contract_id:id,action_date:'2026-11-24',action_description:'Ação de teste'}});
 assert.equal(punctual.status,201,JSON.stringify(punctual));
 for(const route of ['/contracts','/visits','/tracking','/actions','/punctual-actions'])assert.equal((await request(route,{token})).status,200,route);
 const form=new FormData();form.append('files',new Blob(['anexo de teste'],{type:'text/plain'}),'teste.txt');
 const uploaded=await fetch(`${base}/actions/${action.data.id}/files`,{method:'POST',headers:{Authorization:`Bearer ${token}`},body:form});
 assert.equal(uploaded.status,200);const files=await uploaded.json();assert.equal(files.length,1);
 const downloaded=await request(`/actions/${action.data.id}/files/${files[0].id}`,{token});assert.equal(downloaded.data,'anexo de teste');
 assert.equal((await request(`/actions/${action.data.id}/files/${files[0].id}`,{token,method:'DELETE'})).status,200);
});
test('Rondas filters by profile CR and CSV preserves five unquoted columns and spreadsheet formulas',async()=>{
 await db.query("UPDATE platform_users SET cr='91826' WHERE id=$1",[adminId]);
 await db.query("INSERT INTO corp_rondas(tarefa_numero,cr,nome_departamento,nome_roteiro,nome_cliente,nome_guarda,hora_chegada) VALUES(1,'91826','Unidade','Rotina','Cliente, \"teste\"\nNorte','=1+1','2026-12-03 07:00:00'),(2,'99999','Outra unidade','Rotina','Outro cliente','Outra pessoa','2026-12-03 07:00:00')");
 const token=(await request('/auth/login',{method:'POST',body:credentials})).data.token;
 const result=await request('/rondas',{token});assert.equal(result.status,200);assert.equal(result.data.length,1);assert.equal(result.data[0].nome_departamento,'Unidade');
 const sete=await request('/rondas?dataInicio=2026-12-03&dataFim=2026-12-03&horaInicio=07:00&horaFim=07:59',{token});
 assert.deepEqual(sete.data.map(r=>r.hora_chegada),['2026-12-03T07:00:00']);
 const csv=await request('/rondas/export/csv',{token});assert.equal(csv.status,200);assert.ok(csv.data.includes('03/12/2026 07:00:00'));assert.ok(csv.data.includes('Cliente teste Norte'));assert.ok(!csv.data.includes('"'));assert.ok(csv.data.includes("'=1+1"));assert.ok(!csv.data.includes('Outra pessoa'));
 const original=await fetch(base+'/rondas/export/csv?dataInicio=2026-12-03&horaInicio=00:00&dataFim=2026-12-03&horaFim=23:59',{headers:{Authorization:`Bearer ${token}`}});
 assert.equal(original.headers.get('content-disposition'),'attachment; filename=XRLssj_DLGA.csv');
 const expected="\ufeffDados Historicos 3/12/2026 00:00:00 Para 3/12/2026 23:59:00\nNome do Departamento,Nome do Roteiro,Nome do Cliente,Nome do Guarda,Hora chegada\nUnidade,Rotina,Cliente teste Norte,'=1+1,03/12/2026 07:00:00";
 assert.deepEqual(Buffer.from(await original.arrayBuffer()),Buffer.from(expected));
});

test('worker preserves the GPS wall clock through read and upsert', async t=>{
  const {default:corp}=await import('../src/config/corpDb.js');
  const {buscarRondasCorp,upsertRondasBatch}=await import('../src/modules/rondasCorp/module/rondasCorp.repository.js');
  await db.exec(`
    CREATE SCHEMA dbo;
    CREATE TABLE dbo.tarefa(numero bigint,estruturanivel2 text,estruturahierarquiadescricao text,nome text,terminoreal timestamp,finalizadoporhash text);
    CREATE TABLE dbo.recurso(codigohash text,nome text);
    INSERT INTO dbo.recurso VALUES ('abc','Guarda');
    INSERT INTO dbo.tarefa VALUES (700,'91826','/a/b/c/d/e','Rotina','2026-12-03 09:18:30.241123','abc');
  `);
  t.mock.method(corp,'query',(sql,args)=>db.query(sql,args));
  const prev = process.env.RONDAS_CRS, from=process.env.RONDAS_SYNC_FROM;
  try{
    process.env.RONDAS_CRS='91826'; process.env.RONDAS_SYNC_FROM='2026-12-01';
    const rows=await buscarRondasCorp();
    assert.equal(rows[0].hora_chegada,'2026-12-03 09:18:30.241123');
    await upsertRondasBatch(rows);
    assert.equal((await db.query('SELECT hora_chegada::text AS hora FROM corp_rondas WHERE tarefa_numero=700')).rows[0].hora,rows[0].hora_chegada);
  }finally{
    if(prev===undefined) delete process.env.RONDAS_CRS; else process.env.RONDAS_CRS=prev;
    if(from===undefined) delete process.env.RONDAS_SYNC_FROM; else process.env.RONDAS_SYNC_FROM=from;
  }
});

test('Regulatório prepara WhatsApp uma vez por pedido e impede cobrança de NC tratada',async()=>{
  const token=(await request('/auth/login',{method:'POST',body:credentials})).data.token;
  const nc=randomUUID();
  await db.query("INSERT INTO reg_nc(id,auditoria,pergunta_id,numero,pergunta,origem) VALUES($1,$2,$3,42,'Questão','{}')",[nc,randomUUID(),randomUUID()]);
  const body={pedido:randomUUID(),destino:'5511999990000',mensagem:'Atualizar NC #42?'};
  const post=()=>request('/regulatorio/'+nc+'/cobrar-whatsapp',{token,method:'POST',body});
  assert.equal((await post()).data.url,'https://wa.me/5511999990000?text=Atualizar%20NC%20%2342%3F');
  assert.equal((await post()).status,200);
  assert.equal((await db.query('SELECT count(*) AS n FROM reg_nc_evento WHERE nc=$1',[nc])).rows[0].n,1);
  await db.query("UPDATE reg_nc SET estado='Tratada' WHERE id=$1",[nc]);
  assert.equal((await post()).status,409);
});

test('Carteira prepara links para vários contatos e rejeita NC de outra carteira',async()=>{
  const token=(await request('/auth/login',{method:'POST',body:credentials})).data.token;
  const carteira=['Diretoria','Regional','Gerente'];
  const telefones=['5511999990000','5511999990001'];
  const id=randomUUID(),outro=randomUUID();
  for(const [nc,gerente] of [[id,'Gerente'],[outro,'Outro']]){
    await db.query(`INSERT INTO reg_nc(id,auditoria,pergunta_id,numero,pergunta,origem)
      VALUES($1,$2,$3,42,'Questão',$4)`,[nc,randomUUID(),randomUUID(),JSON.stringify({diretor:'Diretoria',regional:'Regional',gerente})]);
  }
  assert.equal((await request('/regulatorio/carteiras',{token,method:'PUT',body:{carteira,telefones}})).status,200);
  const preparar=ids=>request('/regulatorio/carteiras/cobrancas',{token,method:'POST',body:{nivel:'gerente',carteira,ids}});
  assert.equal((await preparar([id,outro])).status,409);
  const resultado=await preparar([id]);
  assert.equal(resultado.status,200);
  assert.deepEqual(resultado.data.links.map(link=>link.telefone),telefones);
  assert.ok(resultado.data.links.every(link=>decodeURIComponent(link.url).includes('PF #42')));
  assert.equal((await db.query('SELECT count(*) AS n FROM reg_nc_evento WHERE nc=$1',[id])).rows[0].n,1);
});

test('Carteira salva inspetores e envia um modelo por número sem repetir o pedido',async t=>{
  const token=(await request('/auth/login',{method:'POST',body:credentials})).data.token;
  const carteira=['Diretoria','Regional','Gerente','Supervisor'];
  const inspetores=[{nome:'Inspetora A',telefone:'5511999990000'},{nome:'Inspetor B',telefone:'5511999990001'}];
  const id=randomUUID();
  await db.query(`INSERT INTO reg_nc(id,auditoria,pergunta_id,numero,pergunta,origem)
    VALUES($1,$2,$3,43,'Questão',$4)`,[id,randomUUID(),randomUUID(),JSON.stringify({
    diretor:'Diretoria',regional:'Regional',gerente:'Gerente',supervisor:'Supervisor'
  })]);
  const env={NC_WHATSAPP_TOKEN:'teste',NC_WHATSAPP_PHONE_ID:'123',NC_WHATSAPP_API_VERSION:'v25.0',NC_WHATSAPP_TEMPLATE:'cobranca_nc'};
  const anterior=Object.fromEntries(Object.keys(env).map(chave=>[chave,process.env[chave]]));
  t.after(()=>{
    for(const [chave,valor] of Object.entries(anterior)){
      if(valor===undefined)delete process.env[chave];
      else process.env[chave]=valor;
    }
  });
  Object.assign(process.env,env);
  const fetchOriginal=globalThis.fetch;
  const chamadas=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(!String(url).startsWith('https://graph.facebook.com/'))return fetchOriginal(url,options);
    chamadas.push(JSON.parse(options.body));
    return Response.json({messages:[{id:'wamid.teste'}]});
  });
  const salvo=await request('/regulatorio/carteiras/inspetores',{token,method:'PUT',body:{carteira,inspetores}});
  assert.deepEqual(salvo.data,inspetores);
  const pedido=randomUUID();
  const enviar=()=>request('/regulatorio/carteiras/cobrancas',{token,method:'POST',body:{nivel:'supervisor',carteira,ids:[id],pedido}});
  const resultado=await enviar();
  assert.equal(resultado.status,200);
  assert.equal(resultado.data.destinatarios.length,2);
  assert.deepEqual((await enviar()).data,resultado.data);
  const ultimo=await request('/regulatorio/carteiras/ultimo-envio?'+new URLSearchParams({carteira:JSON.stringify(carteira)}),{token});
  assert.equal(ultimo.data.pedido,pedido);
  assert.deepEqual(ultimo.data.destinatarios,resultado.data.destinatarios);
  assert.deepEqual(chamadas.map(c=>c.to),inspetores.map(i=>i.telefone));
  assert.deepEqual(chamadas[0].template.components[0].parameters.map(x=>x.text),['Supervisor','1','#43']);
});

test('WhatsApp Web exige sessão e só permite ao administrador iniciar o pareamento',async t=>{
  const token=(await request('/auth/login',{method:'POST',body:credentials})).data.token;
  const anterior=process.env.NC_WHATSAPP_WEB;
  t.after(()=>{
    if(anterior===undefined)delete process.env.NC_WHATSAPP_WEB;
    else process.env.NC_WHATSAPP_WEB=anterior;
  });
  process.env.NC_WHATSAPP_WEB='true';
  const nc=randomUUID();
  const status=await request('/regulatorio/whatsapp-web',{token});
  assert.deepEqual(status.data,{ativo:true,estado:'desconectado'});
  const direto=await request('/regulatorio/'+nc+'/cobrar-whatsapp',{token,method:'POST',body:{
    pedido:randomUUID(),destino:'5511999990000',mensagem:'Teste'
  }});
  assert.equal(direto.status,503);
  const leitor=await request('/regulatorio/whatsapp-web/conectar',{token:readerToken,method:'POST',body:{}});
  assert.ok([401,403].includes(leitor.status));
});

test('sincronização guarda tarefa filha pelo pai e preserva o histórico quando a auditoria sai da origem',async t=>{
  const token=(await request('/auth/login',{method:'POST',body:credentials})).data.token;
  const {default:corp}=await import('../src/config/corpDb.js');
  const auditoria=randomUUID(),perguntaId=randomUUID();
  const termino='2026-12-05T15:00:00.000Z';
  let origem=[{
    auditoria,numero:42,contrato:'CR de teste',pergunta_id:perguntaId,pergunta:'Usa uniforme?',
    origem:{colaborador:'vigilante de teste',mais_recente:true},
    filhas:[{numero:43,nome:'NC - Usa uniforme',status:'REALIZADA',termino}]
  }];
  t.mock.method(corp,'query',async(_sql,args)=>({rows:args.length===1?origem:
    origem.map(pai=>({pai:String(pai.numero),tarefas:pai.filhas}))}));
  const sincronizar=()=>request('/regulatorio/sincronizar',{token,method:'POST',body:{}});
  assert.equal((await sincronizar()).status,200);
  origem=[];
  assert.equal((await sincronizar()).status,200);
  const dados=(await request('/regulatorio',{token})).data;
  const pai=dados.auditorias.find(item=>item.auditoria===auditoria);
  const nc=dados.itens.find(item=>item.pergunta_id===perguntaId);
  assert.equal(pai.origem.colaborador,'vigilante de teste');
  assert.equal(pai.origem.fora_origem,true);
  assert.equal(pai.origem.mais_recente,false);
  assert.deepEqual(pai.origem.tarefas_nc.map(item=>[item.numero,item.realizada]),[[43,true]]);
  assert.equal(nc.estado,'Tratada');
  assert.equal(nc.presente,false);
});

test('a remoção de uma filha aberta preserva seu checklist e não dá baixa na pergunta',async t=>{
  const token=(await request('/auth/login',{method:'POST',body:credentials})).data.token;
  const {default:corp}=await import('../src/config/corpDb.js');
  const auditoria=randomUUID(),pergunta_id=randomUUID();
  const pergunta='Usa uniforme?';
  const realizada={numero:52,nome:'NC - Usa uniforme',status:85,termino:'2026-12-06T15:00:00.000Z'};
  const aberta={numero:53,nome:'NC - Usa uniforme',status:84,prazo:'2026-12-08',
    checklist:[{tipo:2,pergunta:'Foto',resposta:'https://exemplo.test/foto.jpg'}]};
  const pai={auditoria,numero:51,contrato:'CR de teste',pergunta_id,pergunta,origem:{colaborador:'Vigilante Teste'}};
  let filhas=[realizada,aberta];
  t.mock.method(corp,'query',async(_sql,args)=>({rows:args.length===1?[pai]:
    [{pai:String(pai.numero),tarefas:filhas}]}));
  const sincronizar=()=>request('/regulatorio/sincronizar',{token,method:'POST',body:{}});
  assert.equal((await sincronizar()).data.copiadas,2);
  filhas=[realizada];
  const segunda=await sincronizar();
  assert.equal(segunda.status,200,JSON.stringify(segunda.data));
  assert.equal(segunda.data.tratadas,0);
  const {data}=await request('/regulatorio/auditorias/'+auditoria+'/legado',{token});
  const arquivada=data.find(item=>item.numero===aberta.numero);
  assert.equal(arquivada.arquivada,true);
  assert.equal(arquivada.realizada,false);
  assert.deepEqual(arquivada.checklist[0].fotos,['https://exemplo.test/foto.jpg']);
  const {rows:[nc]}=await db.query('SELECT presente,estado FROM reg_nc WHERE pergunta_id=$1',[pergunta_id]);
  assert.deepEqual(nc,{presente:true,estado:'Aberta'});
});

test('admin • senha temporária, expiração, exclusão e novo cadastro sem herdar acessos',async()=>{
  const pessoa={nome:'Usuário temporário',email:'temporario@example.test',senha:'Primeira-ficticia-2026'};
  const post=(path,body,token)=>request(path,{method:'POST',body,token});
  const login=(senha,novaSenha)=>post('/auth/login',{email:pessoa.email,senha,novaSenha});
  await post('/auth/register',pessoa);
  const {rows:[alvo]}=await db.query('UPDATE platform_users SET ativo=true WHERE email=$1 RETURNING id',[pessoa.email]);
  const url='/admin/users/'+alvo.id;
  const adminToken=(await post('/auth/login',credentials)).data.token;
  assert.ok(adminToken);
  const conta={senhaAdmin:credentials.senha,email:pessoa.email,temporaria:'Outra-ficticia-2026'};
  const reset=(body=conta,token=adminToken)=>post(url+'/reset-password',body,token);
  const excluir=(body=conta,token=adminToken)=>request(url,{method:'DELETE',token,body});
  const normal=(await login(pessoa.senha)).data.token;
  assert.ok(normal);
  assert.equal((await reset(conta,normal)).status,403);
  assert.equal((await excluir(conta,normal)).status,403);
  assert.equal((await reset({...conta,senhaAdmin:'errada'})).status,403);
  assert.equal((await reset({...conta,temporaria:'curta'})).status,400);
  assert.equal((await request('/admin/users/'+adminId.toUpperCase(),{method:'DELETE',token:adminToken,body:conta})).status,400);
  assert.equal((await reset()).status,204);
  assert.equal((await request('/auth/me',{token:normal})).status,401);
  assert.equal((await login(pessoa.senha)).status,401);
  const resposta=await login(conta.temporaria);
  assert.equal(resposta.data.trocarSenha,true);
  assert.equal(resposta.data.token,undefined);
  assert.equal((await login(conta.temporaria,conta.temporaria)).status,400);
  await db.query("UPDATE platform_users SET senha_temporaria_ate=now()-interval '1 hour' WHERE id=$1",[alvo.id]);
  assert.equal((await login(conta.temporaria)).status,401);
  assert.equal((await reset()).status,204);
  const senha='Definitiva-ficticia-2026';
  const token=(await login(conta.temporaria,senha)).data.token;
  assert.ok(token);
  assert.equal((await login(conta.temporaria)).status,401);
  assert.equal((await login(senha)).status,200);
  assert.equal((await excluir({...conta,email:'outra@example.test'})).status,400);
  await db.query("INSERT INTO platform_audit(actor_id,action) VALUES($1,'historico')",[alvo.id]);
  assert.equal((await excluir()).status,204);
  assert.equal((await request('/auth/me',{token})).status,401);
  assert.equal((await login(senha)).status,401);
  assert.equal((await reset()).status,404);
  assert.equal((await request(url,{method:'PATCH',token:adminToken,body:{role:'user',ativo:true,crs:[],permissions:{}}})).status,404);
  assert.ok(!(await request('/admin/users',{token:adminToken})).data.users.some(u=>u.id===alvo.id));
  const audit=(await db.query('SELECT action,details FROM platform_audit WHERE target_id=$1 ORDER BY id',[alvo.id])).rows;
  assert.deepEqual(audit.map(a=>a.action),['user.password.reset','user.password.reset','user.deleted']);
  assert.deepEqual(audit[0].details,{email:pessoa.email});
  assert.equal((await post('/auth/register',pessoa)).status,202);
  const {rows:[nova]}=await db.query('SELECT * FROM platform_users WHERE email=$1',[pessoa.email]);
  assert.notEqual(nova.id,alvo.id);
  assert.equal(nova.ativo,false);
  assert.deepEqual(nova.permissions,{});
});
