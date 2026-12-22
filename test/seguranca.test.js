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
  const config={nome:'Plantão',email:'ssma@example.test',telefone:'5511000000000',ativo:true};
  const {link}=await api(200,'seguranca/config',admin,config,'PUT');
  const cadastro={nome:'Liderança',telefone:'11999999999'};
  await api(403,'ssma-publico/cadastro',null,cadastro);
  chave=link.split('#')[1];
  const {id:liderId}=await api(201,'ssma-publico/cadastro',null,cadastro);
  const pedido=randomUUID(),acesso='a'.repeat(64),form=new FormData();
  for(const [k,v] of Object.entries({liderId,pedido,acesso,colaborador:'Pessoa',matricula:'123',cliente:'Empresa',cr:'345',
    ocorrido:'2021-05-01T08:10',inicio:'08:00',local:'Na unidade',ponto:'Portaria',descricao:'Relato',parte:'Mão',lado:'Direito',
    atendimento:'UPA',saude:'Afastado',testemunhas:'Nenhuma',obito:'Não',semFoto:'Sem câmera'}))form.set(k,v);
  for(let i=0;i<2;i++)await api(201,'ssma-publico/comunicar',null,form);
  await entregar('email',config,async()=>{throw Error();});
  let mensagem;
  await entregar('whatsapp',config,async(d,a,t)=>{mensagem=t;return 'Enviado pelo WhatsApp Web';});
  assert.ok(mensagem.includes(pedido)&&!mensagem.includes('Pessoa'));
  const {casos}=await api(200,'seguranca',admin);
  assert.equal(casos.length,1);
  assert.deepEqual(casos[0].alertas,{whatsapp:'Confirmado',email:'Revisar'});
  const path='seguranca/'+pedido;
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
  assert.equal((await api(200,'seguranca',admin)).casos[0].depoimento,true);
});
