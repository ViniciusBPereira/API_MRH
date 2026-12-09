import { parentPort, workerData } from 'node:worker_threads';
import { lerXlsx } from './ler-xlsx.js';

try {
  const { portal, efetivos, documentos } = workerData;
  const resultado = {
    portal: portal ? await lerXlsx(portal) : null,
    demitidos: efetivos ? await lerXlsx(efetivos, documentos) : null,
  };
  parentPort.postMessage({ resultado });
} catch (error) {
  const mensagem = error.code ? 'Não foi possível abrir a planilha XLSX.' : error.message;
  parentPort.postMessage({ erro: mensagem });
}
