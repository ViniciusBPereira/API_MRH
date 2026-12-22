import {createHash} from 'node:crypto';

export function assinatura(c){
  const numero=String(c.telefone||'').replace(/\D/g,'').replace(/^55(?=\d{11}$)/,'');
  return createHash('sha256').update(String(c.email||'').trim().toLowerCase()+'|'+numero).digest('hex');
}

// Exclusivo para o piloto. Nunca executa DDL nem altera contas ou sessões.
export async function limparPiloto(pool,aplicar=false,esperada='7ea5dec8d41762acec030bb156ab1eeba0e5cb1eb08af71d82b36a0124d1184a'){
  const db=await pool.connect();
  try{
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout='3s'");
    const {rows:[config]}=await db.query("SELECT dados FROM ssma_config WHERE id=1 FOR UPDATE");
    const anterior=await db.query("SELECT 1 FROM platform_audit WHERE action='ssma.limpeza_piloto' LIMIT 1");
    if(anterior.rows.length){
      await db.query('ROLLBACK');
      return 'Sem alterações. Limpeza do teste #1 já concluída.';
    }
    const {rows}=await db.query(`SELECT id,lider_id FROM ssma_acidentes WHERE protocolo=1
      AND upper(trim(dados->>'colaborador'))='TESTE'
      AND upper(trim(dados->>'cliente'))='TESTE'
      AND upper(trim(dados->>'cr'))='TESTE'
      AND ocorrido='2026-12-22 06:53:00-03'::timestamptz
      AND etapa='Recebido' AND revisao=1 FOR UPDATE`);
    if(rows.length!==1||assinatura(config.dados)!==esperada) {
      await db.query('ROLLBACK');
      return 'Sem alterações. Caso ou contato diferente do piloto, ou limpeza já realizada.';
    }
    const {id,lider_id}=rows[0];
    const outros=await db.query('SELECT 1 FROM ssma_acidentes WHERE id<>$1 LIMIT 1',[id]);
    const envios=await db.query('SELECT estado FROM ssma_alertas WHERE acidente=$1 FOR UPDATE',[id]);
    if(outros.rows.length||envios.rows.some(a=>a.estado==='Em envio')){
      await db.query('ROLLBACK');
      return 'Sem alterações. Há outra ocorrência ou um envio em andamento.';
    }
    if(!aplicar){
      await db.query('ROLLBACK');
      return 'Simulação OK. Apenas o teste #1 e o contato de teste foram identificados.';
    }
    await db.query('DELETE FROM ssma_alertas WHERE acidente=$1',[id]);
    await db.query('DELETE FROM ssma_anexos WHERE acidente=$1',[id]);
    await db.query('DELETE FROM ssma_acidentes WHERE id=$1',[id]);
    await db.query('DELETE FROM ssma_lideres WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM ssma_acidentes WHERE lider_id=$1)',[lider_id]);
    await db.query('UPDATE ssma_config SET dados=$1,atualizado=now() WHERE id=1',[JSON.stringify({
      ativo:false,robo:false,avisarGrupo:false,grupo:config.dados.grupo||'',feriados:config.dados.feriados||''
    })]);
    await db.query("INSERT INTO platform_audit(action,target_id) VALUES('ssma.limpeza_piloto','1')");
    await db.query('COMMIT');
    return 'Teste #1 e contato de teste removidos. Formulário e robô pausados.';
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
