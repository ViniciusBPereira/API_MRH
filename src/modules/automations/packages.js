import yauzl from 'yauzl';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export const MAX_PACKAGE=1024*1024*1024;
export const MAX_EXPANDED=2*1024*1024*1024;
export const root=()=>path.resolve(process.env.AUTOMATIONS_ROOT || 'automation-storage');
export function packagePath(id){if(!/^[0-9a-f-]{36}$/i.test(id))throw new Error('Identificador inválido.');return path.join(root(),'packages',`${id}.zip`);}
export function safeName(name){
 if(!name||name.includes('\\')||name.startsWith('/')||name.includes(':')||/[\x00-\x1f]/.test(name))return false;
 return name.replace(/\/$/,'').split('/').every(s=>s&&s!=='.'&&s!=='..'&&!/[. ]$/.test(s)&&! /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
}
export async function inspectZip(filename,entrypoint,{allowAmbiguous=false,runtime}={}){
 const names=[];let expanded=0;const seen=new Set();
 await new Promise((resolve,reject)=>yauzl.open(filename,{lazyEntries:true,validateEntrySizes:true,strictFileNames:true},(err,zip)=>{
   if(err)return reject(new Error('ZIP inválido ou não suportado.'));
   const fail=message=>{zip.close();reject(new Error(message));};
   zip.on('error',()=>fail('Não foi possível ler o ZIP.'));
   zip.on('end',resolve);
   zip.on('entry',entry=>{
     const name=entry.fileName;
     if(!safeName(name))return fail('O ZIP contém um caminho inválido.');
     const type=(entry.externalFileAttributes>>>16)&0o170000;
     if(type && ![0o100000,0o040000].includes(type))return fail('Links simbólicos e arquivos especiais não são permitidos.');
     if(entry.generalPurposeBitFlag&1)return fail('ZIP protegido por senha não é suportado.');
     if(seen.has(name.toLowerCase()))return fail('O ZIP contém caminhos duplicados.');seen.add(name.toLowerCase());
     expanded+=entry.uncompressedSize;
     if(seen.size>25000||expanded>MAX_EXPANDED)return fail('Limite do ZIP: 25 mil entradas e 2 GB descompactados.');
     if(!name.endsWith('/'))names.push(name);zip.readEntry();
   });zip.readEntry();
 }));
 if(!names.length)throw new Error('O ZIP está vazio.');
 const first=names[0].split('/')[0];const prefix=names.every(n=>n.startsWith(first+'/'))?first+'/':'';
 const relative=names.map(n=>n.slice(prefix.length));
 const extension=runtime==='python'?/\.py$/:runtime==='node'?/\.[cm]?js$/:/\.(py|[cm]?js)$/;
 const candidates=relative.filter(n=>!/(^|\/)(node_modules|\.venv|venv|__pycache__|\.git|[^/]*chrome_profile)(\/|$)/i.test(n)&&extension.test(n)).sort((a,b)=>a.split('/').length-b.split('/').length||a.localeCompare(b)).slice(0,100);
 let selection_required=false;
 let entry=entrypoint?.trim();
 if(!entry)entry=['main.py','app.py','index.js','main.js'].find(n=>extension.test(n)&&relative.includes(n));
 if(!entry){const atRoot=candidates.filter(n=>!n.includes('/'));if(atRoot.length===1)entry=atRoot[0];}
 if(!entry&&allowAmbiguous&&candidates.length){entry=candidates[0];selection_required=true;}
 if(!entry||!safeName(entry)||!relative.includes(entry))throw new Error('Informe o arquivo inicial existente no ZIP, por exemplo main.py ou index.js.');
 const hash=createHash('sha256');for await(const chunk of createReadStream(filename))hash.update(chunk);
 return {entrypoint:entry,package_root:prefix,package_sha256:hash.digest('hex'),file_count:names.length,candidates,selection_required};
}
