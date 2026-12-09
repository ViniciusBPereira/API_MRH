import multer from 'multer';
import {permit} from '../../platform/auth.js';
import pool from '../../config/db.js';

const upload=multer({storage:multer.memoryStorage(),limits:{files:1,fields:0,fileSize:8*1024*1024}}).single('arquivo');
const formatos=[
 ['application/pdf',Buffer.from('%PDF-')],
 ['image/png',Buffer.from('89504e470d0a1a0a','hex')],
 ['image/jpeg',Buffer.from('ffd8ff','hex')]
];
export function validarEvidencia(file){
 const arquivo=file?.buffer;
 const formato=arquivo&&formatos.find(([,marca])=>arquivo.subarray(0,marca.length).equals(marca));
 if(!formato)return null;
 const nome=file.originalname.replace(/[\\/\x00-\x1f]/g,'_').slice(0,180);
 return {arquivo,nome,mime:formato[0]};
}
export function anexos(router){
 router.get('/:id/anexos',async(req,res)=>{
   const {rows}=await pool.query('SELECT a.id,a.nome,a.criado,coalesce(a.operador,u.nome) AS autor FROM reg_nc_anexo a JOIN platform_users u ON u.id=a.autor WHERE nc=$1 ORDER BY criado DESC',[req.params.id]);
   res.json(rows);
 });
 router.get('/:id/anexos/:arquivo',async(req,res)=>{
   if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(req.params.arquivo))return res.sendStatus(400);
   const {rows}=await pool.query('SELECT nome,mime,arquivo FROM reg_nc_anexo WHERE nc=$1 AND id=$2',[req.params.id,req.params.arquivo]);
   if(!rows.length)return res.sendStatus(404);
   res.attachment(rows[0].nome).type(rows[0].mime).send(Buffer.from(rows[0].arquivo));
 });
 router.post('/:id/anexos',permit('regulatorio','tratar'),(req,res,next)=>upload(req,res,e=>e?res.status(400).json({mensagem:'Envie um arquivo por vez, de até 8 MB.'}):next()),async(req,res)=>{
   const id=req.get('X-Anexo-Id');
   if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id||''))return res.sendStatus(400);
   const evidencia=validarEvidencia(req.file);
   if(!evidencia)return res.status(400).json({mensagem:'Selecione uma foto JPG ou PNG, ou um documento PDF.'});
   const resultado=await pool.query(`INSERT INTO reg_nc_anexo(id,nc,autor,nome,mime,arquivo)
     SELECT $1,id,$3,$4,$5,$6 FROM reg_nc WHERE id=$2 AND presente ON CONFLICT(id) DO NOTHING RETURNING id`,
     [id,req.params.id,req.user.id,evidencia.nome,evidencia.mime,evidencia.arquivo]);
   if(!resultado.rowCount){
     const existente=await pool.query('SELECT 1 FROM reg_nc_anexo WHERE id=$1 AND nc=$2 AND autor=$3',[id,req.params.id,req.user.id]);
     if(!existente.rowCount)return res.status(409).json({mensagem:'A NC não está disponível para anexar evidência.'});
   }
   res.sendStatus(204);
 });
}
