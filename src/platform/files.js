import path from 'node:path';
export function attachmentPath(storedPath){
  const normalized=String(storedPath || '').replaceAll('\\','/');
  if(!/^\/?uploads\/(action-plans|punctual-actions)\/[^/]+$/.test(normalized))throw new Error('Caminho de anexo inválido.');
  const root=path.resolve('uploads');
  const absolute=path.resolve(normalized.replace(/^\//,''));
  if(!absolute.startsWith(root+path.sep))throw new Error('Anexo fora do diretório autorizado.');
  return absolute;
}
