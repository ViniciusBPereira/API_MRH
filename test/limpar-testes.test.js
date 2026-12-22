import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setupDatabase} from './database.js';
import pool from '../src/config/db.js';
import {limparTestes} from '../src/modules/seguranca/limpar-testes.js';
test('limpeza #2 e #3 exige correspondência, preserva outros casos e só remove líderes sem uso', async t=>{
  const db=await setupDatabase();
  t.after(()=>db.close());
  await db.exec(`INSERT INTO ssma_lideres(id,nome,telefone) VALUES(gen_random_uuid(),'A','1'),(gen_random_uuid(),'B','2');
    INSERT INTO ssma_acidentes(id,protocolo,dados,ocorrido,lider_id) VALUES
    (gen_random_uuid(),2,'{"cr":"10555","colaborador":"Exemplo"}','2026-12-22 10:00-03',(SELECT id FROM ssma_lideres WHERE nome='A')),
    (gen_random_uuid(),3,'{"cr":"10555","colaborador":"Outro"}','2001-01-01 01:00-02',(SELECT id FROM ssma_lideres WHERE nome='B')),
    (gen_random_uuid(),4,'{}',now(),(SELECT id FROM ssma_lideres WHERE nome='A'));
    INSERT INTO ssma_alertas(acidente,canal) SELECT id,'email' FROM ssma_acidentes;
    INSERT INTO ssma_anexos(id,acidente,tipo,mime,arquivo) SELECT gen_random_uuid(),id,'Foto','image/png','a' FROM ssma_acidentes;`);
  await assert.rejects(limparTestes(pool,true),/cancelada/);
  await db.exec(`UPDATE ssma_acidentes SET dados='{"cr":"10555","colaborador":"TESTE"}' WHERE protocolo=3`);
  assert.match(await limparTestes(pool),/Simulação/);
  assert.equal((await db.query('SELECT * FROM ssma_acidentes')).rows.length,3);
  assert.match(await limparTestes(pool,true),/removidos/);
  for(const tabela of ['ssma_acidentes','ssma_alertas','ssma_anexos','ssma_lideres'])
    assert.equal((await db.query('SELECT * FROM '+tabela)).rows.length,1);
  assert.match(await limparTestes(pool,true),/Nada alterado/);
});
