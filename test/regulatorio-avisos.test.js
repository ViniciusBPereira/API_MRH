import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setupDatabase} from './database.js';
import {despacharAvisos,prepararAvisos} from '../src/modules/regulatorio/avisos.js';
import {sincronizarNC} from '../src/modules/regulatorio/sincronizacao.js';
import corp from '../src/config/corpDb.js';

const gerente='5511999999001',supervisor='5511999999002';
const autor='cca459c9-6ee5-44c6-acbe-55e0b053dc7c';
const base='https://exemplo.test';
process.env.JWT_SECRET='segredo-de-teste-do-regulatorio';

async function auditoria(db,numero,cr,execucao,estado='Aberta'){
  const id=randomUUID();
  const origem={cr_id:cr,execucao,colaborador:'Vigilante Teste',mais_recente:true};
  await db.query('INSERT INTO reg_auditoria VALUES($1,$2,$3,$4)',[id,numero,cr,JSON.stringify(origem)]);
  await db.query('INSERT INTO reg_nc(auditoria,pergunta_id,numero,pergunta,origem,estado) VALUES($1,$2,$3,$4,$5,$6)',
    [id,randomUUID(),numero,'Pergunta de teste',JSON.stringify(origem),estado]);
  return {id,origem};
}

test('avisa gerente e supervisor, deduplica e reutiliza o mesmo link da auditoria',async()=>{
  const db=await setupDatabase();
  try{
    await db.query('INSERT INTO reg_nc_contatos_cr VALUES($1,$2,$3)',['CR1',[gerente],[gerente,supervisor]]);
    const {id}=await auditoria(db,10,'CR1','2026-12-08T12:00:00');
    await auditoria(db,11,'CR1','2026-12-07T12:00:00');
    await auditoria(db,12,'CR2','2026-12-08T12:00:00');
    await auditoria(db,13,'CR1','2026-12-08T12:00:00','Tratada');
    const inicio='2026-12-08T00:00:00-03:00';
    await prepararAvisos(db,inicio);
    await prepararAvisos(db,inicio);
    const chamadas=[];
    const enviar=async(destino,texto)=>{
      chamadas.push({destino,texto});return {estado:'Enviado pelo WhatsApp Web',mensagemId:'teste'};
    };
    assert.equal(await despacharAvisos(db,base,enviar,()=>false),false);
    assert.equal(chamadas.length,0);
    for(let i=0;i<2;i++)assert.equal(await despacharAvisos(db,base,enviar,()=>true),true);
    await prepararAvisos(db,inicio);
    assert.equal(await despacharAvisos(db,base,enviar,()=>true),false);
    assert.deepEqual(chamadas.map(c=>c.destino).sort(),[gerente,supervisor]);
    assert.equal(chamadas[0].texto,chamadas[1].texto);
    assert.match(chamadas[0].texto,/Auditoria PF #10/);
    assert.equal((await db.query('SELECT id FROM reg_auditoria_link WHERE auditoria=$1',[id])).rows.length,1);
  }finally{await db.close();}
});

test('sincronização automática atualiza só as auditorias consultadas',async t=>{
  const db=await setupDatabase();
  try{
    const antiga=await auditoria(db,10,'CR1','2026-11-01T12:00:00');
    const nova={auditoria:randomUUID(),numero:11,contrato:'CR1',origem:{cr_id:'CR1',execucao:'2026-12-08T12:00:00',mais_recente:true},
      pergunta_id:randomUUID(),pergunta:'Teste'};
    const posto={...nova,pergunta_id:randomUUID(),pergunta:'O POSTO É PATRIMONIAL OU VSPP?'};
    const contrato={...nova,pergunta_id:randomUUID(),pergunta:'O CONTRATO POSSUI SERVIÇOS DE VIGILÂNCIA E CONTROLE DE ACESSO SIMULTÂNEOS?'};
    t.mock.method(corp,'query',async(sql,args)=>{
      assert.equal(args.length,2);
      return {rows:sql.includes('WITH finalizadas')?[nova,posto,contrato]:[]};
    });
    await sincronizarNC({autor,desde:'2026-12-08 00:00:00'});
    assert.equal((await db.query('SELECT origem FROM reg_auditoria WHERE auditoria=$1',[antiga.id])).rows[0].origem.mais_recente,false);
    assert.equal((await db.query('SELECT presente FROM reg_nc WHERE auditoria=$1',[antiga.id])).rows[0].presente,true);
    assert.deepEqual((await db.query('SELECT pergunta_id FROM reg_nc WHERE auditoria=$1 AND presente',[nova.auditoria])).rows,[{pergunta_id:nova.pergunta_id}]);
    assert.ok((await db.query('SELECT ultima_automatica FROM reg_nc_sync')).rows[0].ultima_automatica);
  }finally{await db.close();}
});
