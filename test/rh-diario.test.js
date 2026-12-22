import test from 'node:test';
import assert from 'node:assert/strict';
import {setupDatabase} from './database.js';
import pool from '../src/config/db.js';
import {periodoDiario,executarDiaria} from '../src/modules/rh/agenda.js';

test('RH • agenda às 06h de São Paulo em fins de semana e virada do mês',()=>{
  assert.equal(periodoDiario(new Date('2026-03-01T08:59:59Z')),null);
  assert.deepEqual(periodoDiario(new Date('2026-03-01T09:00:00Z')),{de:'2026-01-31',ate:'2026-03-01'});
  assert.deepEqual(periodoDiario(new Date('2026-01-04T02:59:59Z')),{de:'2025-12-05',ate:'2026-01-03'});
  assert.equal(periodoDiario(new Date('2026-01-04T03:00:00Z')),null);
});

test('RH • uma execução por dia, reinício, falha, concorrência e recuperação',async t=>{
  const db=await setupDatabase();
  t.after(()=>db.close());
  const periodo=n=>periodoDiario(new Date('2026-03-0'+n+'T15:00:00Z'));
  let chamadas=0;
  const consultar=async p=>{
    chamadas++;
    return [{DS_ID:1,RA_NOME:'Exemplo',RA_MAT:'001',DS_CR:'012',DS_ULT_DIA_TRAB:p.ate,DS_ID_PROCESSO_RESCISAO:4}];
  };
  await Promise.all([executarDiaria(pool,periodo(1),consultar),executarDiaria(pool,periodo(1),consultar)]);
  await executarDiaria(pool,periodo(1),consultar);
  assert.equal(chamadas,1);
  await executarDiaria(pool,periodo(2),async()=>[]);
  assert.deepEqual((await db.query('SELECT origem,usuario,gravadas FROM rh_importacoes ORDER BY id')).rows,
    [1,0].map(gravadas=>({origem:'Automática',usuario:null,gravadas})));
  await assert.rejects(executarDiaria(pool,periodo(3),async()=>{throw Error('Falha simulada');}),/simulada/);
  await executarDiaria(pool,periodo(3),consultar);
  assert.equal(chamadas,1);
  assert.equal(await executarDiaria(pool,periodo(4),async()=>{throw Object.assign(Error(),{statusRh:429});}),'ocupada');
  await executarDiaria(pool,periodo(4),consultar);
  await db.query("INSERT INTO rh_agenda(dia,inicio) VALUES ('2026-03-05',now()-interval '15 minutes')");
  await executarDiaria(pool,periodo(5),consultar);
  assert.equal(chamadas,3);
  assert.deepEqual((await db.query('SELECT estado FROM rh_agenda ORDER BY dia')).rows.map(r=>r.estado),
    ['concluida','concluida','falha','concluida','concluida']);
});
