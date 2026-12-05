import pool from "../../../config/db.js";        // banco LOCAL
import corpPool from "../../../config/corpDb.js"; // banco CORPORATIVO (VPN)

/**
 * ============================
 * BANCO CORPORATIVO
 * ============================
 */

/**
 * Busca TODAS as rondas dos CRs informados
 * ⚠️ SEM filtro incremental
 */
export async function buscarRondasCorp({
  crs=(process.env.RONDAS_CRS || '').split(',').map(v=>v.trim()).filter(Boolean),
  desde=process.env.RONDAS_SYNC_FROM || '2026-10-16 00:00:00',
}={}) {
  const query = `
    SELECT
      tarefa.numero AS tarefa_numero,
      LEFT(tarefa.estruturanivel2, 5) AS cr,
      split_part(tarefa.estruturahierarquiadescricao, '/', 5) AS nome_departamento,
      tarefa.nome AS nome_roteiro,
      split_part(tarefa.estruturahierarquiadescricao, '/', 6) AS nome_cliente,
      recurso.nome AS nome_guarda,
      NULL AS numero_dispositivo,
      -- O DW guarda a hora civil sem fuso. Texto preserva também os microssegundos no upsert.
      to_char(tarefa.terminoreal, 'YYYY-MM-DD HH24:MI:SS.US') AS hora_chegada,
      NULL AS evento,
      NULL AS processing_mode_for_alarm,
      NULL AS remark
    FROM dbo.tarefa
    INNER JOIN dbo.recurso
      ON recurso.codigohash = tarefa.finalizadoporhash
    WHERE
      LEFT(tarefa.estruturanivel2, 5) = ANY($1::text[])
      AND tarefa.terminoreal >= $2::timestamp
    ORDER BY tarefa.numero
  `;

  if(!crs.length) throw new Error('Configure RONDAS_CRS antes de iniciar o worker.');
  const result = await corpPool.query(query,[crs,desde]);
  return result.rows;
}

/**
 * ============================
 * BANCO LOCAL (UPSERT EM LOTE)
 * ============================
 */

/**
 * Insere / Atualiza rondas em lote
 * (substitui exists + insert + update)
 */
export async function upsertRondasBatch(rondas, db=pool) {

  if (!rondas || rondas.length === 0) return;

  const CHUNK_SIZE = 1000;

  for (let i = 0; i < rondas.length; i += CHUNK_SIZE) {

    const chunk = rondas.slice(i, i + CHUNK_SIZE);

    const columns = Object.keys(chunk[0]);

    const values = [];
    const placeholders = [];

    chunk.forEach((row, rowIndex) => {

      const rowPlaceholders = columns.map((_, colIndex) => {
        const paramIndex = rowIndex * columns.length + colIndex + 1;
        return `$${paramIndex}`;
      });

      placeholders.push(`(${rowPlaceholders.join(",")})`);

      values.push(...columns.map(col => row[col]));
    });

    const updateSet = columns
      .filter(col => col !== "tarefa_numero")
      .map(col => `${col} = EXCLUDED.${col}`)
      .join(", ");

    const query = `
      INSERT INTO corp_rondas (${columns.join(",")})
      VALUES ${placeholders.join(",")}
      ON CONFLICT (tarefa_numero)
      DO UPDATE SET
      ${updateSet},
      synced_at = now()
    `;

    await db.query(query, values);

  }

}
