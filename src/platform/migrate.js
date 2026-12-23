import { readFile } from 'node:fs/promises';

const migrations = [
  '001-platform',
  '002-automations',
  '003-automation-review',
  '004-linux-desktop',
  '005-automation-observability',
  '006-automation-internal-schedule',
  '007-tratativas-nc',
  '008-evidencias-nc',
  '009-auditorias-pf',
  '010-acessos-legados',
  '011-rondas-multiplos-crs',
  '012-reg-carteiras',
  '013-reg-inspetores-whatsapp',
  '014-reg-whatsapp-grupos',
  '015-reg-links-auditoria',
  '016-reg-avisos-whatsapp',
  '018-reg-igesp',
  '019-igesp-notificacoes',
  '020-seguranca',
  '021-ssma-gerentes',
  '022-rh',
  '023-rh-diario',
  '024-rh-geral',
  '025-contas',
  '026-rh-contato',
  '027-asos',
];

export async function migrate(pool,{somenteGerentes=false,somenteRH=false,somenteContas=false}={}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serializa implantações simultâneas. O lock é liberado com a transação.
    await client.query('SELECT pg_advisory_xact_lock(701901)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS platform_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz DEFAULT now()
      )
    `);

    if(somenteGerentes){
      const anterior=await client.query("SELECT 1 FROM platform_migrations WHERE name='020-seguranca'");
      if(!anterior.rowCount)throw Error('Execute npm run migrate para ativar o SSMA.');
    }
    for (const name of somenteContas?['025-contas']:somenteRH?['022-rh','023-rh-diario','024-rh-geral','026-rh-contato']:somenteGerentes?['021-ssma-gerentes']:migrations) {
      const applied = await client.query('SELECT 1 FROM platform_migrations WHERE name=$1', [name]);
      if (applied.rowCount) continue;

      const file = new URL(`../../migrations/${name}.sql`, import.meta.url);
      await client.query(await readFile(file, 'utf8'));
      await client.query('INSERT INTO platform_migrations(name) VALUES($1)', [name]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
