import * as repo from "./rondasCorpExport.repository.js";

/**
 * =====================================================
 * NORMALIZAÇÃO DOS CRs
 * =====================================================
 * Aceita:
 * - 91962
 * - "91962"
 * - "91962,91826"
 * - [91962, 91826]
 * - ["91962", "91826"]
 *
 * Remove valores vazios, inválidos e duplicados.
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
 * LISTAGEM PARA FRONTEND (JSON)
 * =====================================================
 * 🔒 FILTRADO PELOS CRs AUTORIZADOS DO PERFIL
 * 📅 FILTRO OPCIONAL POR DATA
 * ⏰ FILTRO OPCIONAL POR HORA
 * 🧭 FILTRO OPCIONAL POR ROTEIRO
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

  // Segurança: impede consultas sem CR autorizado
  if (crs.length === 0) {
    throw new Error("Nenhum CR autorizado no perfil");
  }

  return repo.listarRondas({
    cr: crs,
    dataInicio: dataInicio || null,
    dataFim: dataFim || null,
    horaInicio: horaInicio || null,
    horaFim: horaFim || null,
    roteiro: roteiro || null,
    limit: Number(limit),
    offset: Number(offset),
  });
}

/**
 * =====================================================
 * FORMATA DATA PARA PADRÃO BR (CSV)
 * =====================================================
 * DD/MM/YYYY HH:mm:ss
 */
function formatDateBR(date) {
  if (!date) return "";

  const d = new Date(date);

  if (isNaN(d.getTime())) return "";

  const pad = (n) => String(n).padStart(2, "0");

  return (
    `${pad(d.getDate())}/` +
    `${pad(d.getMonth() + 1)}/` +
    `${d.getFullYear()} ` +
    `${pad(d.getHours())}:` +
    `${pad(d.getMinutes())}:` +
    `${pad(d.getSeconds())}`
  );
}

/**
 * =====================================================
 * FORMATA DATA + HORA PARA CABEÇALHO CSV
 * =====================================================
 * Saída: 26/1/2026 7:00:00
 */
function formatDateHoraHeader(data, hora) {
  if (!data) return "";

  const h = hora || "00:00:00";
  const horaFinal = h.length === 5 ? `${h}:00` : h;

  const [yyyy, mm, dd] = data.split("-");

  return `${Number(dd)}/${Number(mm)}/${yyyy} ${horaFinal}`;
}

/**
 * =====================================================
 * EXPORTAÇÃO CSV
 * =====================================================
 * 🔒 FILTRADO PELOS CRs AUTORIZADOS DO PERFIL
 * 📅⏰ FILTRO POR INTERVALO DATA/HORA
 * ❌ SEM PAGINAÇÃO
 *
 * ❌ NÃO EXPORTA:
 * - Evento
 * - Número do dispositivo
 * - processing mode for alarm
 * - remark
 */
export async function gerarCsvRondas({
  cr,
  dataInicio,
  dataFim,
  horaInicio,
  horaFim,
  roteiro,
}) {
  const crs = normalizarCRs(cr);

  // Segurança: impede exportações sem CR autorizado
  if (crs.length === 0) {
    throw new Error("Nenhum CR autorizado no perfil");
  }

  /**
   * =====================================================
   * CONSULTA TODOS OS CRs AUTORIZADOS
   * =====================================================
   */
  const dados = await repo.listarRondasParaCsv(
    crs,
    dataInicio || null,
    dataFim || null,
    horaInicio || null,
    horaFim || null,
    roteiro || null,
  );

  /**
   * =====================================================
   * HEADERS FINAIS DO CSV
   * =====================================================
   */
  const headers = [
    "Nome do Departamento",
    "Nome do Roteiro",
    "Nome do Cliente",
    "Nome do Guarda",
    "Hora chegada",
  ];

  /**
   * =====================================================
   * LINHA 1 — PERÍODO DO RELATÓRIO
   * =====================================================
   */
  let linhaPeriodo = "Dados Historicos";

  if (dataInicio || dataFim) {
    const inicio = formatDateHoraHeader(
      dataInicio,
      horaInicio
    );

    const fim = formatDateHoraHeader(
      dataFim,
      horaFim
    );

    if (inicio && fim) {
      linhaPeriodo += ` ${inicio} Para ${fim}`;
    } else if (inicio) {
      linhaPeriodo += ` ${inicio}`;
    }
  }

  /**
   * =====================================================
   * FORMATAÇÃO DOS VALORES DO CSV
   * =====================================================
   * Mantém o comportamento original.
   */
  const escape = (value) => {
    if (value === null || value === undefined) {
      return "";
    }

    return String(value);
  };

  /**
   * =====================================================
   * MONTAGEM DO CSV
   * =====================================================
   */
  const lines = [
    linhaPeriodo,
    headers.join(","),

    ...dados.map((row) =>
      headers
        .map((header) => {
          let value = row[header];

          if (header === "Hora chegada") {
            value = formatDateBR(value);
          }

          return escape(value);
        })
        .join(","),
    ),
  ];

  // BOM UTF-8 para Excel
  return "\ufeff" + lines.join("\n");
}

/**
 * =====================================================
 * STATUS DA ÚLTIMA SINCRONIZAÇÃO
 * =====================================================
 * (controle global, NÃO filtra por CR)
 */
export async function obterUltimaSincronizacao() {
  return repo.getUltimaSincronizacao();
}
