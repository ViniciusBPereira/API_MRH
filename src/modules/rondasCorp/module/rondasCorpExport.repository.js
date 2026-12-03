import pool from "../../../config/db.js";

/**
 * =====================================================
 * LISTAGEM PARA FRONTEND
 * =====================================================
 * 🔒 Filtrado por CR
 * 📅⏰ Filtro opcional por INTERVALO DATETIME
 * 🧭 Filtro opcional por ROTEIRO (contém)
 *
 * ❌ EXCLUI automaticamente:
 *   - nome_roteiro contendo "Visita"
 *   - nome_guarda = "Sistema"
 *
 * ⚠️ hora_chegada = timestamp WITHOUT time zone
 * ⚠️ NÃO CONVERTER TIMEZONE
 */
export async function listarRondas({
  crs,
  dataInicio,
  dataFim,
  horaInicio,
  horaFim,
  roteiro,
  limit = 50,
  offset = 0,
}) {
  const params = [crs];
  const where = [
    "cr::text = ANY($1::text[])",
    "nome_roteiro NOT ILIKE '%visita%'",
    "nome_guarda NOT ILIKE 'sistema'", // 👈 NOVO FILTRO
  ];

  /**
   * =====================================================
   * INTERVALO DATETIME (STRING PURA)
   * =====================================================
   */
  if (dataInicio || dataFim) {
    const dtInicio = dataInicio
      ? `${dataInicio} ${normalizarHora(horaInicio) || "00:00:00"}`
      : "0001-01-01 00:00:00";

    const dtFim = dataFim
      ? `${dataFim} ${normalizarHora(horaFim) || "23:59:59"}`
      : "9999-12-31 23:59:59";

    params.push(dtInicio, dtFim);
    where.push(
      `hora_chegada BETWEEN $${params.length - 1} AND $${params.length}`
    );
  }

  /**
   * =====================================================
   * ROTEIRO (CONTÉM)
   * =====================================================
   */
  if (roteiro) {
    params.push(`%${roteiro}%`);
    where.push(`nome_roteiro ILIKE $${params.length}`);
  }

  params.push(limit, offset);

  const result = await pool.query(
    `
    SELECT
      cr,
      tarefa_numero,
      nome_departamento,
      nome_roteiro,
      nome_cliente,
      nome_guarda,
      -- Preserve a hora local do timestamp sem fuso ao serializar o JSON.
      to_char(hora_chegada, 'YYYY-MM-DD"T"HH24:MI:SS') AS hora_chegada
    FROM corp_rondas
    WHERE ${where.join(" AND ")}
    ORDER BY corp_rondas.hora_chegada DESC, tarefa_numero DESC
    LIMIT $${params.length - 1}
    OFFSET $${params.length}
    `,
    params,
  );

  return result.rows;
}

/**
 * =====================================================
 * EXPORTAÇÃO CSV
 * =====================================================
 * ❌ EXCLUI automaticamente:
 *   - nome_roteiro contendo "Visita"
 *   - nome_guarda = "Sistema"
 */
export async function listarRondasParaCsv(
  crs,
  dataInicio,
  dataFim,
  horaInicio,
  horaFim,
  roteiro,
) {
  const params = [crs];
  const where = [
    "cr::text = ANY($1::text[])",
    "nome_roteiro NOT ILIKE '%visita%'",
    "nome_guarda NOT ILIKE 'sistema'", // 👈 NOVO FILTRO
  ];

  if (dataInicio || dataFim) {
    const dtInicio = dataInicio
      ? `${dataInicio} ${normalizarHora(horaInicio) || "00:00:00"}`
      : "0001-01-01 00:00:00";

    const dtFim = dataFim
      ? `${dataFim} ${normalizarHora(horaFim) || "23:59:59"}`
      : "9999-12-31 23:59:59";

    params.push(dtInicio, dtFim);
    where.push(
      `hora_chegada BETWEEN $${params.length - 1} AND $${params.length}`
    );
  }

  if (roteiro) {
    params.push(`%${roteiro}%`);
    where.push(`nome_roteiro ILIKE $${params.length}`);
  }

  const result = await pool.query(
    `
    SELECT
      cr AS "CR",
      nome_departamento AS "Nome do Departamento",
      nome_roteiro      AS "Nome do Roteiro",
      nome_cliente      AS "Nome do Cliente",
      nome_guarda       AS "Nome do Guarda",
      to_char(hora_chegada, 'DD/MM/YYYY HH24:MI:SS') AS "Hora chegada"
    FROM corp_rondas
    WHERE ${where.join(" AND ")}
    ORDER BY hora_chegada DESC, tarefa_numero DESC
    `,
    params,
  );

  return result.rows;
}

/**
 * =====================================================
 * NORMALIZA HORA
 * =====================================================
 */
function normalizarHora(hora) {
  if (!hora) return null;
  return hora.length === 5 ? `${hora}:00` : hora;
}

/**
 * =====================================================
 * STATUS DE SINCRONIZAÇÃO
 * =====================================================
 */
export async function getUltimaSincronizacao() {
  const result = await pool.query(`
    SELECT last_sync_at, last_tarefa_numero
    FROM sync_control
    WHERE name = 'rondas_corp'
  `);

  return result.rows[0];
}
