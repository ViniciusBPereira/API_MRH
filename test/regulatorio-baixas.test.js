import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pool from '../src/config/db.js';
import {setupDatabase} from './database.js';
import {identificarBaixas,aplicarBaixas} from '../src/modules/regulatorio/baixas.js';

const auditoria=randomUUID();
const termino='2026-11-01T12:00:00Z';
const filha=(nome,numero,status='FINALIZADA')=>({nome,numero,status,termino});
const pergunta=(texto,filhas)=>({auditoria,pergunta_id:randomUUID(),pergunta:texto,filhas});

test('aplica a baixa à pergunta correspondente e mantém as outras abertas',()=>{
  const filhas=[filha('NC - LOGO GRABER',101),filha('NC - VALIDADE CRACHÁ',102,'EM ABERTO')];
  const logo=pergunta('TEM LOGO DA GRABER?',filhas);
  const cracha=pergunta('O CRACHÁ ESTÁ DENTRO DA VALIDADE DE 2 ANOS?',filhas);
  assert.deepEqual(identificarBaixas([logo,cracha]).baixas.map(x=>x.pergunta_id),[logo.pergunta_id]);
  filhas.push(filha('NC - LOGO GRABER',103,'EM ABERTO'));
  assert.equal(identificarBaixas([logo,cracha]).baixas.length,0);
});

test('tarefas ambíguas ou sem término não encerram a auditoria',()=>{
  const filhas=[filha('NC',101)];
  const a=pergunta('Primeira pergunta?',filhas), b=pergunta('Segunda pergunta?',filhas);
  assert.deepEqual(identificarBaixas([a,b]),{baixas:[],semVinculo:1});
  assert.equal(identificarBaixas([a]).baixas.length,1);
  filhas[0].termino=null;
  assert.equal(identificarBaixas([a]).baixas.length,0);
});

test('status 85 realiza a filha mesmo com data ausente e outros códigos ficam abertos',()=>{
  const filhas=[{nome:'NC - LOGO GRABER',numero:101,status:85,termino:null}];
  const nc=pergunta('TEM LOGO DA GRABER?',filhas);
  assert.deepEqual(identificarBaixas([nc]).baixas[0].tarefas,[101]);
  assert.equal(identificarBaixas([nc]).baixas[0].termino,null);
  filhas[0].status='84';
  assert.equal(identificarBaixas([nc]).baixas.length,0);
});

test('três filhas finalizadas entre quatro correspondem às cinco respostas negativas da auditoria',()=>{
  const filhas=[
    filha('NC - CRACHÁ VIGILANTE',1,'ABERTA'),
    filha('NC - LOGO GRABER',2),
    filha('NC - VALIDADE CRACHÁ',3),
    filha('NC - CNV NÃO IGUAL',4),
  ];
  const perguntas=[
    'TEM CRACHÁ PADRÃO VIGILANTE?','TEM LOGO DA GRABER?',
    'O CRACHA ESTÁ DENTRO DA VALIDADE DE 2 ANOS?','Nº DA CNV NO CRACHA É IGUAL AO DA CNV?',
    'O CONTRATO POSSUI SERVIÇOS DE VIGILÂNCIA E CONTROLE DE ACESSO SIMULTÂNEOS?',
  ];
  const {baixas}=identificarBaixas(perguntas.map(descricao=>pergunta(descricao,filhas)));
  assert.deepEqual(baixas.flatMap(baixa=>baixa.tarefas),[2,3,4]);
});

test('guarda a data da filha, preserva as notas e respeita uma reabertura manual',async()=>{
  const db=await setupDatabase();
  try{
    const autor=randomUUID(),nc=randomUUID(),pid=randomUUID();
    await db.query("INSERT INTO platform_users(id,nome,email,senha_hash) VALUES($1,'Admin','teste@example.test','teste')",[autor]);
    await db.query("INSERT INTO reg_nc(id,auditoria,pergunta_id,numero,pergunta,origem,nota) VALUES($1,$2,$3,1,'Teste','{}','Nota manual')",[nc,auditoria,pid]);
    const baixas=[{auditoria,pergunta_id:pid,termino,tarefas:[101]}];
    assert.equal(await aplicarBaixas(pool,baixas,autor),1);
    const {rows}=await db.query('SELECT estado,nota,conclusao,versao FROM reg_nc');
    assert.equal(rows[0].estado,'Tratada');
    assert.equal(rows[0].nota,'Nota manual');
    assert.equal(new Date(rows[0].conclusao).getTime(),Date.parse(termino));
    assert.equal(rows[0].versao,2);
    assert.equal(await aplicarBaixas(pool,baixas,autor),0);
    await db.exec("UPDATE reg_nc SET estado='Em tratativa',conclusao=NULL");
    assert.equal(await aplicarBaixas(pool,baixas,autor),0);
    assert.equal((await db.query("SELECT detalhe FROM reg_nc_evento")).rows[0].detalhe.tarefas[0],101);
  }finally{await db.close();}
});

test('consulta do DW associa filhas pelo número da auditoria e pelo checklist correto', async t=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const {default:corp}=await import('../src/config/corpDb.js');
  const {buscarAuditorias}=await import('../src/modules/regulatorio/gps.js');
  const dw=new PGlite();
  t.mock.method(corp,'query',(sql,args)=>dw.query(sql,args));
  try{
    await dw.exec(`
      CREATE SCHEMA dw_vista;
      CREATE TABLE dw_vista.dm_cr(id_cr text,descricao text,diretorregional text,gerenteregional text,gerente text,supervisor text);
      CREATE TABLE dw_vista.ft_tarefa(id uuid,numero int,estruturaidcr text,nome text,status text,
        terminoreal timestamptz,executadopor text,checklistid uuid,tarefapai int,prazo timestamptz,inicioreal timestamptz);
      CREATE TABLE dw_vista.ft_checklist_resposta_full(id int,tarefaid uuid,perguntaid uuid,perguntadescricao text,
        conteudo text,checklistid uuid,tipo int,ultimaresposta timestamp,data timestamp);
      INSERT INTO dw_vista.dm_cr(id_cr,descricao) VALUES ('1','Contrato');
    `);
    const pai='cd453789-0ae2-41c0-a0bb-0f369386be78', filha='893ec618-cf04-4840-a284-b8a61133dee4';
    await dw.query("INSERT INTO dw_vista.ft_tarefa VALUES($1,42,'1','Auditoria','FINALIZADA',now(),null,$2,null)",[auditoria,pai]);
    await dw.query("INSERT INTO dw_vista.ft_checklist_resposta_full VALUES(1,$1,$2,'TEM LOGO DA GRABER?','Não',$3,1,now(),now())",[auditoria,randomUUID(),pai]);
    for(const [numero,checklist,origem] of [[50,filha,42],[51,filha,43],[52,randomUUID(),42]]){
      await dw.query("INSERT INTO dw_vista.ft_tarefa VALUES($1,$2,'1','NC - LOGO GRABER','Realizada',now(),null,$3,$4)",[randomUUID(),numero,checklist,origem]);
    }
    await dw.query(`INSERT INTO dw_vista.ft_checklist_resposta_full VALUES
      (2,$1,NULL,$2,'Vigilante anterior',$3,1,now()-interval '1 day',now()),
      (3,$1,NULL,$2,'vigilante Jucimarques Barbosa re089005',$3,1,now(),now()),
      (4,$1,NULL,$2,'https://exemplo.test/foto.jpg',$3,2,now()+interval '1 day',now())`,
      [auditoria,'"INFORME O(A) RESPONSÁVEL PELO ATEDIMENTO:"',pai]);
    const rows=await buscarAuditorias();
    assert.equal(rows[0].origem.colaborador,'vigilante Jucimarques Barbosa re089005');
    assert.equal(rows.length,1);
    assert.deepEqual(rows[0].filhas.map(tarefa=>tarefa.numero),[50]);
    assert.deepEqual(identificarBaixas(rows).baixas[0].tarefas,[50]);
  }finally{await dw.close();}
});
