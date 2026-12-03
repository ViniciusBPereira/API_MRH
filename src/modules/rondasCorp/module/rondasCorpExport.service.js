import * as repo from "./rondasCorpExport.repository.js";

/**
 * =====================================================
 * LISTAGEM PARA FRONTEND (JSON)
 * =====================================================
 * 🔒 FILTRADO PELO CR DO PERFIL
 * 📅 FILTRO OPCIONAL POR DATA
 * ⏰ FILTRO OPCIONAL POR HORA
 * 🧭 FILTRO OPCIONAL POR ROTEIRO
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
  if (!crs?.length) {
    throw new Error("CR do perfil não informado");
  }

  return repo.listarRondas({
    crs,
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
 * 🔒 FILTRADO PELO CR DO PERFIL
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
  crs,
  dataInicio,
  dataFim,
  horaInicio,
  horaFim,
  roteiro,
}) {
  if (!crs?.length) {
    throw new Error("CR do perfil não informado");
  }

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
    const inicio = formatDateHoraHeader(dataInicio, horaInicio);
    const fim = formatDateHoraHeader(dataFim, horaFim);

    if (inicio && fim) {
      linhaPeriodo += ` ${inicio} Para ${fim}`;
    } else if (inicio) {
      linhaPeriodo += ` ${inicio}`;
    }
  }

  // O importador do Inova espera cinco campos sem delimitadores de texto.
  const campo = (valor) => {
    const texto = String(valor ?? '').replaceAll('"', '').replace(/[^\S\r\n]*[,\r\n][,\s]*/g, ' ');
    return /^\s*[=+@-]|^[\t\r]/.test(texto) ? "'" + texto : texto;
  };

  const lines = [
    linhaPeriodo,        // Linha 1 — título
    headers.join(","),   // Linha 2 — cabeçalho
    ...dados.map((row) =>
      headers
        .map((header) => campo(row[header]))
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
