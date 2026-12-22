import {conteudo} from '../src/modules/seguranca/relatorio.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setupDatabase} from './database.js';
import {entregar} from '../src/modules/seguranca/alertas.js';

test('SSMA • fluxo público, autorização, comunicação única, alertas e acompanhamento',async t=>{
  process.env.NODE_ENV='test';
  process.env.JWT_SECRET='private-test-only-0012345678901234567890';
  process.env.MRH_SESSOES_COMPARTILHADAS='false';
  const db=await setupDatabase();
  const {default:app}=await import('../src/app.js');
  const server=app.listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  t.after(async()=>{server.close();await db.close();});
  let chave='';
  async function api(status,path,token,body,method=body?'POST':'GET'){
    const multipart=body instanceof FormData;
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(!multipart&&body?{'Content-Type':'application/json'}:{}),'X-SSMA-Link':chave},
      body:multipart?body:JSON.stringify(body)});
    const texto=await r.text();
    assert.equal(r.status,status,path+' '+texto.slice(0,100));
    if(texto.startsWith('{'))return JSON.parse(texto);
  }
  await api(401,'seguranca');
  let admin;
  for(const role of ['admin','user']){
    const body={email:role+'@example.test',nome:'Test User',senha:'Test-password-1234'};
    await api(202,'auth/register',null,body);
    await db.query('UPDATE platform_users SET ativo=true,role=$1 WHERE email=$2',[role,body.email]);
    const {token}=await api(200,'auth/login',null,body);
    if(role==='admin')admin=token;
    else await api(403,'seguranca',token);
  }
  await api(403,'seguranca',admin);
  await db.query("UPDATE platform_users SET permissions=$1 WHERE role='admin'",[JSON.stringify({seguranca:['view','tratar','configurar']})]);
  const config={ativo:true};
  const linhas=[{cr:'345',gerente:'Maria',email:'maria@example.test'},{cr:'0034',gerente:'João',email:'joao@example.test'}];
  await api(200,'seguranca/gerentes',admin,{linhas},'PUT');
  await api(400,'seguranca/gerentes',admin,{linhas:[...linhas,linhas[0]]},'PUT');
  await api(400,'seguranca/gerentes',admin,{linhas:[{...linhas[0],email:'a@b.c,x@y.z'}]},'PUT');
  await api(403,'ssma-publico/crs?q=34');
  const {link}=await api(200,'seguranca/config',admin,config,'PUT');
  const cadastro={nome:'Liderança',telefone:'11999999999'};
  await api(403,'ssma-publico/cadastro',null,cadastro);
  chave=link.split('#')[1];
  assert.deepEqual(await api(200,'ssma-publico/crs?q=34'),{crs:['345','0034']});
  const {id:liderId}=await api(201,'ssma-publico/cadastro',null,cadastro);
  const pedido=randomUUID(),acesso='a'.repeat(64),form=new FormData();
  for(const [k,v] of Object.entries({liderId,pedido,acesso,colaborador:'Pessoa',matricula:'123',cliente:'Empresa',cr:'345',
    ocorrido:'2021-05-01T08:10',inicio:'08:00',local:'Na unidade',ponto:'Portaria',descricao:'Relato',parte:'Mão',lado:'Direito',
    atendimento:'UPA',saude:'Afastado',testemunhas:'Nenhuma',obito:'Não',semFoto:'Sem câmera'}))form.set(k,v);
  form.set('cr','999');
  await api(400,'ssma-publico/comunicar',null,form);
  form.set('cr','345');
  for(let i=0;i<2;i++)await api(201,'ssma-publico/comunicar',null,form);
  await api(200,'seguranca/gerentes',admin,{linhas:[{...linhas[0],email:'novo@example.test'}]},'PUT');
  let mensagem;
  let enviosEmail=0;
  const enviarEmail=async(d,a,t,{pdf})=>{enviosEmail++;mensagem={d,a,t,pdf};return 'Outlook confirmou o envio.';};
  await entregar('email',config,enviarEmail,undefined,async(caso,interno)=>{
    assert.equal(interno,false);
    const html=conteudo(caso,interno);
    for(const valor of ['Pessoa','345','Mão','UPA','Afastado','Sem câmera','Relato'])assert.ok(html.includes(valor));
    assert.doesNotMatch(html,/Tratativa do SSMA/);
    return Buffer.from('%PDF-1.4');
  });
  await entregar('email',config,enviarEmail);
  assert.equal(enviosEmail,1);
  assert.match(mensagem.pdf.nome,/^SSMA-\d+-[a-f0-9]{12}\.pdf$/);
  assert.equal(Buffer.from(mensagem.pdf.base64,'base64').toString(),'%PDF-1.4');
  assert.equal(mensagem.d,'maria@example.test');
  assert.match(mensagem.t,/Maria.*345.*tratativa/s);
  assert.doesNotMatch(mensagem.t,/Pessoa|Afastado|11999999999/);
  assert.equal(await entregar('whatsapp',config,async()=>assert.fail()),undefined);
  const {casos}=await api(200,'seguranca',admin);
  assert.equal(casos.length,1);
  assert.deepEqual(casos[0].alertas,{email:'Confirmado'});
  const path='seguranca/'+pedido;
  await api(401,path+'/relatorio.pdf');
  await api(401,path+'/alertas');
  await api(200,path+'/alertas',admin);
  await api(404,'seguranca/'+randomUUID()+'/relatorio.pdf',admin);
  const caso=await api(200,path,admin);
  assert.equal(caso.acesso,undefined);
  const saude={saude:'Retorno',nota:'Teste',acesso};
  await api(204,'ssma-publico/saude',null,saude);
  const dados={saude:'Retorno',responsavel:'Equipe',revisao:caso.revisao,etapa:'Encerrado',tipo:'Acidente típico',nota:'Teste',aplicaveis:['Depoimento'],concluidas:[]};
  await api(400,path,admin,dados,'PUT');
  dados.concluidas=dados.aplicaveis;
  await api(409,path,admin,dados,'PUT');
  dados.revisao++;
  await api(204,path,admin,dados,'PUT');
  await api(404,'ssma-publico/saude',null,saude);
  const encerrado=await api(200,path,admin);
  const relatorio=conteudo(encerrado,true);
  assert.match(relatorio,/Relato.*Tratativa do SSMA.*Encerrado.*Depoimento.*Histórico/s);
  assert.doesNotMatch(conteudo(encerrado),/Tratativa do SSMA|Encerrado|Histórico/);
  assert.ok(conteudo({...encerrado,dados:{descricao:'<img src=x>'}}).includes('&lt;img src=x&gt;'));
  if(process.env.SSMA_CHROMIUM){
    const pdf=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path+'/relatorio.pdf',{headers:{Authorization:'Bearer '+admin}});
    assert.equal(pdf.status,200);
    assert.equal(pdf.headers.get('content-type'),'application/pdf');
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
  }
  assert.equal((await api(200,'seguranca',admin)).casos[0].depoimento,true);

  await api(400,'seguranca/config',admin,{...config,avisarGrupo:true},'PUT');
  const comGrupo={...config,grupo:'123@g.us',avisarGrupo:true,chave};
  await db.query("UPDATE ssma_config SET dados=$1 WHERE id=1",[JSON.stringify(comGrupo)]);
  const novo=randomUUID();
  form.set('pedido',novo);form.set('acesso','b'.repeat(64));
  for(let i=0;i<2;i++)await api(201,'ssma-publico/comunicar',null,form);
  let disparos=0;
  await entregar('email',comGrupo,async()=>{disparos++;},undefined,async()=>{throw Error();});
  await entregar('email',comGrupo,async()=>{disparos++;});
  assert.equal(disparos,0);
  const envios=[];
  const enviar=async(d,a,t)=>{envios.push({d,a,t});return 'Enviado pelo WhatsApp Web';};
  await entregar('grupo',comGrupo,enviar);
  await entregar('grupo',comGrupo,enviar);
  assert.equal(envios.length,1);
  assert.equal(envios[0].d,comGrupo.grupo);
  assert.ok(envios[0].t.endsWith('/seguranca?caso='+novo+'#tratativa'));
  assert.match(envios[0].t,/CR 345.*08:10.*Na unidade/s);
  assert.doesNotMatch(envios[0].t,/Pessoa|Empresa|Relato|comunicar-acidente|Afastado|11999999999/);
  assert.equal((await api(200,'seguranca/'+novo,admin)).dados.grupoAviso,undefined);
  form.set('pedido',randomUUID());form.set('acesso','c'.repeat(64));
  await api(201,'ssma-publico/comunicar',null,form);
  await entregar('grupo',{...comGrupo,grupo:'456@g.us'},enviar);
  assert.equal(envios.length,1);
});

test('limpeza limitada ao piloto, sem afetar ocorrências diferentes ou contato novo',async t=>{
  const {default:pool}=await import('../src/config/db.js');
  const {limparPiloto,assinatura}=await import('../src/modules/seguranca/piloto.js');
  const db=await setupDatabase();
  t.after(()=>db.close());
  const id=randomUUID(),lider=randomUUID();
  const config={telefone:'5511000000000',email:'teste@example.test',ativo:true,grupo:'99@g.us',feriados:'2026-12-25'};
  await db.query('UPDATE ssma_config SET dados=$1',[JSON.stringify(config)]);
  await db.query("INSERT INTO ssma_lideres(id,nome,telefone) VALUES($1,'Teste','11000000000')",[lider]);
  await db.query("INSERT INTO ssma_acidentes(id,lider_id,dados,ocorrido) VALUES($1,$2,$3,'2026-12-22 06:53:00-03')",[id,lider,JSON.stringify({colaborador:'Real',cliente:'TESTE',cr:'TESTE'})]);
  await db.query("INSERT INTO ssma_alertas(acidente,canal,estado) VALUES($1,'email','Revisar')",[id]);
  await db.query("INSERT INTO ssma_anexos(id,acidente,tipo,mime,arquivo) VALUES($1,$2,'Foto','image/jpeg',$3)",[randomUUID(),id,Buffer.from([1])]);
  const chave=assinatura(config);
  assert.match(await limparPiloto(pool,true,chave),/Sem alterações/);
  await db.query("UPDATE ssma_acidentes SET dados=$1",[JSON.stringify({colaborador:'TESTE',cliente:'TESTE',cr:'TESTE'})]);
  assert.match(await limparPiloto(pool,true,'outro'),/Sem alterações/);
  assert.match(await limparPiloto(pool,false,chave),/Simulação OK/);
  assert.match(await limparPiloto(pool,true,chave),/removidos/);
  for(const tabela of ['ssma_lideres','ssma_acidentes','ssma_anexos','ssma_alertas'])assert.equal((await db.query('SELECT 1 FROM '+tabela)).rows.length,0);
  assert.deepEqual((await db.query('SELECT dados FROM ssma_config')).rows[0].dados,{ativo:false,robo:false,avisarGrupo:false,grupo:config.grupo,feriados:config.feriados});
  assert.match(await limparPiloto(pool,true,chave),/Sem alterações/);
});

test('migração do SSMA mantém a chave e os registros, sem reaproveitar destinos antigos',async t=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const {readFile}=await import('node:fs/promises');
  const {migrate}=await import('../src/platform/migrate.js');
  const db=new PGlite();
  t.after(()=>db.close());
  const pool={connect:async()=>({release(){},async query(sql,args){
    if(!args&&sql.includes('CREATE TABLE ssma_gerentes'))return db.exec(sql);
    const r=await db.query(sql,args);
    return {...r,rowCount:r.rows.length};
  }})};
  await db.exec(await readFile(new URL('../migrations/020-seguranca.sql',import.meta.url),'utf8'));
  await db.exec(`CREATE TABLE platform_migrations(name text PRIMARY KEY);
    INSERT INTO platform_migrations VALUES ('020-seguranca');
    UPDATE ssma_config SET dados='{"ativo":true,"chave":"teste","grupo":"123@g.us","robo":true,"email":"antigo@example.test"}';
    INSERT INTO ssma_acidentes(id,dados,ocorrido) VALUES(gen_random_uuid(),'{}',now());
    INSERT INTO ssma_alertas(acidente,canal) SELECT id,'whatsapp' FROM ssma_acidentes;`);
  await migrate(pool,{somenteGerentes:true});
  await migrate(pool,{somenteGerentes:true});
  assert.deepEqual((await db.query('SELECT dados FROM ssma_config')).rows[0].dados,
    {ativo:true,chave:'teste',grupo:'',avisarGrupo:false});
  assert.equal((await db.query('SELECT estado FROM ssma_alertas')).rows[0].estado,'Desativado');
});
