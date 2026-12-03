import { createHash,createCipheriv,createDecipheriv,randomBytes } from 'node:crypto';
const keys=new Set(['Enter','Tab','Escape','Backspace','Delete','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','SelectAll']);
export function validInput(v){
 if(!v||typeof v!=='object')return false;
 const allowed={click:['type','x','y'],key:['type','key'],text:['type','text']}[v.type];
 if(!allowed||Object.keys(v).some(k=>!allowed.includes(k)))return false;
 if(v.type==='click')return ['x','y'].every(k=>typeof v[k]==='number'&&Number.isFinite(v[k])&&v[k]>=0&&v[k]<=1);
 if(v.type==='key')return keys.has(v.key);
 return v.type==='text'&&typeof v.text==='string'&&v.text.length>0&&v.text.length<=1000&&!v.text.includes('\0');
}
const key=()=>createHash('sha256').update('automation-input:'+process.env.JWT_SECRET).digest();
export function sealInput(value){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString('base64');}
export function openInput(value){const bytes=Buffer.from(value,'base64');const cipher=createDecipheriv('aes-256-gcm',key(),bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8'));}
