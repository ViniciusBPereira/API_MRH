import pool from "../../../config/db.js";

/**
 * =====================================================
 * LISTAGEM PARA FRONTEND
 * =====================================================
 * 🔒 Filtrado por um ou múltiplos CRs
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
  cr,
  dataInicio,
  dataFim,
  horaInicio,
  horaFim,
  roteiro,
  limit = 50,
  offset = 0,
}) {
  const crs = normalizarCRs(cr);

  // Segurança: não retorna dados sem CR autorizado
  if (crs.length === 0) {
    return [];
  }

  const params = [crs];

  const where = [
    "cr = ANY($1)",
    "nome_roteiro NOT ILIKE '%visita%'",
    "nome_guarda NOT ILIKE 'sistema'",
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

    where.push(
      `nome_roteiro ILIKE $${params.length}`
    );
  }

  params.push(limit, offset);

  const result = await pool.query(
    `
    SELECT
      tarefa_numero,
      nome_departamento,
      nome_roteiro,
      nome_cliente,
      nome_guarda,
      hora_chegada
    FROM corp_rondas
    WHERE ${where.join(" AND ")}
    ORDER BY hora_chegada DESC, tarefa_numero DESC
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
 * 🔒 Filtrado por um ou múltiplos CRs
 *
 * ❌ EXCLUI automaticamente:
 *   - nome_roteiro contendo "Visita"
 *   - nome_guarda = "Sistema"
 */
export async function listarRondasParaCsv(
  cr,
  dataInicio,
  dataFim,
  horaInicio,
  horaFim,
  roteiro,
) {
  const crs = normalizarCRs(cr);

  // Segurança: não retorna dados sem CR autorizado
  if (crs.length === 0) {
    return [];
  }

  const params = [crs];

  const where = [
    "cr = ANY($1)",
    "nome_roteiro NOT ILIKE '%visita%'",
    "nome_guarda NOT ILIKE 'sistema'",
  ];

  /**
   * =====================================================
   * INTERVALO DATETIME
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

    where.push(
      `nome_roteiro ILIKE $${params.length}`
    );
  }

  const result = await pool.query(
    `
    SELECT
      nome_departamento AS "Nome do Departamento",
      nome_roteiro      AS "Nome do Roteiro",
      nome_cliente      AS "Nome do Cliente",
      nome_guarda       AS "Nome do Guarda",
      hora_chegada      AS "Hora chegada"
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
 * NORMALIZA CRs
 * =====================================================
 * Aceita:
 *
 * 91962
 * "91962"
 * "91962,91826"
 * [91962, 91826]
 * ["91962", "91826"]
 *
 * Remove:
 * - Valores vazios
 * - Valores inválidos
 * - CRs duplicados
 */
function normalizarCRs(cr) {
  if (cr === null || cr === undefined) {
    return [];
  }

  const valores = Array.isArray(cr) ? cr : [cr];

  return [
    ...new Set(
      valores
        .flatMap(valor => String(valor ?? "").split(","))
        .map(valor => valor.trim())
        .filter(valor => /^\d+$/.test(valor))
    ),
  ];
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
