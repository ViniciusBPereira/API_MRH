import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import pool from '../config/db.js';
import { authenticate, adminOnly, safeUser } from './auth.js';
import { applications, validPermissions } from './catalog.js';

export const router = Router();
const emailOf = v => typeof v === 'string' ? v.trim().toLowerCase() : '';
const emailValid = v => v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const passwordValid = v => typeof v === 'string' && v.length >= 12 && Buffer.byteLength(v) <= 72;
const fail = (res, status, mensagem) => res.status(status).json({ mensagem });

// Shared PostgreSQL counters enforce login throttling across API replicas.
async function throttle(req, res, next) {
  const key = `${req.ip}:${req.path}`;
  const result = await pool.query(`INSERT INTO platform_rate_limits(key,count,reset_at) VALUES ($1,1,now()+interval '15 minutes')
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN platform_rate_limits.reset_at<now() THEN 1 ELSE platform_rate_limits.count+1 END,
    reset_at=CASE WHEN platform_rate_limits.reset_at<now() THEN now()+interval '15 minutes' ELSE platform_rate_limits.reset_at END RETURNING count`, [key]);
  if (result.rows[0].count > 30) { res.set('Retry-After','900'); return fail(res,429,'Muitas tentativas. Aguarde 15 minutos.'); }
  next();
}
router.post('/auth/register', throttle, async (req,res) => {
  const { nome, senha } = req.body; const email = emailOf(req.body.email);
  if (typeof nome !== 'string' || nome.trim().length < 2 || nome.length > 160 || !emailValid(email) || !passwordValid(senha))
    return fail(res,400,'Informe nome, e-mail válido e senha de 12 a 72 bytes.');
  const hash = await bcrypt.hash(senha,12);
  await pool.query(`INSERT INTO platform_users(id,nome,email,senha_hash) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING`,[randomUUID(),nome.trim(),email,hash]);
  res.status(202).json({ mensagem:'Solicitação recebida. Se o e-mail ainda não estava cadastrado, aguarde a aprovação. Somente um administrador pode liberar sua conta e suas permissões.' });
});
router.post('/auth/login', throttle, async (req,res) => {
  const email=emailOf(req.body.email), senha=req.body.senha;
  if (!emailValid(email) || typeof senha !== 'string' || Buffer.byteLength(senha)>72) return fail(res,401,'E-mail, senha ou acesso inválidos.');
  const {rows} = await pool.query('SELECT * FROM platform_users WHERE email=$1',[email]);
  const user=rows[0];
  const dummy='$2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW';
  const valid=await bcrypt.compare(senha,user?.senha_hash || dummy);
  if(!valid || !user?.ativo) return fail(res,401,'E-mail, senha ou acesso inválidos.');
  const sid=randomUUID(), duracao=req.body.lembrar===true?30*24*3600:8*3600;
  await pool.query(`INSERT INTO platform_sessions(id,user_id,expires_at) VALUES($1,$2,now()+$3::int*interval '1 second')`,[sid,user.id,duracao]);
  await pool.query('UPDATE platform_users SET ultimo_login=now() WHERE id=$1',[user.id]);
  const token=jwt.sign({},process.env.JWT_SECRET,{algorithm:'HS256',subject:user.id,jwtid:sid,issuer:'qualidade-platform',audience:'qualidade-web',expiresIn:duracao});
  res.json({ token, usuario:safeUser(user) });
});
router.use(authenticate);
router.get('/auth/me',(req,res)=>res.json({usuario:req.user,applications}));
router.post('/auth/logout',async(req,res)=>{await pool.query('DELETE FROM platform_sessions WHERE id=$1',[req.sessionId]);res.sendStatus(204);});
router.post('/auth/password',async(req,res)=>{
  if(!passwordValid(req.body.senha) || typeof req.body.atual!=='string') return fail(res,400,'Informe a senha atual e uma nova senha de 12 a 72 bytes.');
  const {rows}=await pool.query('SELECT senha_hash FROM platform_users WHERE id=$1',[req.user.id]);
  if(!await bcrypt.compare(req.body.atual,rows[0].senha_hash)) return fail(res,400,'Senha atual inválida.');
  const client=await pool.connect();
  try {await client.query('BEGIN');await client.query('UPDATE platform_users SET senha_hash=$1 WHERE id=$2',[await bcrypt.hash(req.body.senha,12),req.user.id]);await client.query('DELETE FROM platform_sessions WHERE user_id=$1',[req.user.id]);await client.query('COMMIT');res.sendStatus(204);}
  catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
});
router.get('/admin/users',adminOnly,async(req,res)=>{
  const {rows}=await pool.query('SELECT id,nome,email,role,ativo,cr,crs,permissions,created_at,ultimo_login FROM platform_users ORDER BY created_at DESC');
  res.json({users:rows,applications});
});
router.get('/admin/audit',adminOnly,async(req,res)=>{
  const {rows}=await pool.query(`SELECT a.*,u.nome AS actor FROM platform_audit a LEFT JOIN platform_users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 100`);res.json(rows);
});
router.patch('/admin/users/:id',adminOnly,async(req,res)=>{
  const {role,ativo,permissions}=req.body;
  const raw = req.body.crs ?? (req.body.cr === null ? [] : [req.body.cr]);
  if (!Array.isArray(raw) || !raw.every(code => typeof code === 'string' && /^\d{1,30}$/.test(code.trim()))) {
    return fail(res,400,'Informe códigos de CR numéricos com até 30 dígitos cada.');
  }
  const crs = [...new Set(raw.map(code => code.trim()))];
  if(!/^[0-9a-f-]{36}$/i.test(req.params.id)) return fail(res,400,'Conta inválida.');
  if(!['user','admin'].includes(role) || typeof ativo!=='boolean') return fail(res,400,'Confira o perfil e a situação da conta.');
  if(!validPermissions(permissions)) return fail(res,400,'Para liberar funcionalidades, marque também o acesso à aplicação.');
  if(permissions.rondas?.includes('view') && !crs.length) return fail(res,400,'Informe pelo menos um CR autorizado para Rondas.');
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    // Serializes admin changes, preventing concurrent removal of the last admin.
    await client.query('SELECT pg_advisory_xact_lock(701902)');
    const actor=await client.query('SELECT role,ativo FROM platform_users WHERE id=$1',[req.user.id]);
    if(actor.rows[0]?.role!=='admin' || !actor.rows[0]?.ativo){await client.query('ROLLBACK');return fail(res,403,'Acesso administrativo revogado.');}
    const existing=await client.query('SELECT * FROM platform_users WHERE id=$1 FOR UPDATE',[req.params.id]);
    if(!existing.rowCount){await client.query('ROLLBACK');return fail(res,404,'Usuário não encontrado.');}
    if(req.params.id===req.user.id && (!ativo || role!=='admin')){await client.query('ROLLBACK');return fail(res,400,'Você não pode remover seu próprio acesso administrativo.');}
    const result=await client.query('UPDATE platform_users SET role=$1,ativo=$2,cr=$3,crs=$6,permissions=$4 WHERE id=$5 RETURNING *',[role,ativo,crs[0] ?? null,JSON.stringify(permissions),req.params.id,crs]);
    await client.query(`INSERT INTO platform_audit(actor_id,action,target_id,details) VALUES($1,'user.access.updated',$2,$3)`,[req.user.id,req.params.id,JSON.stringify({before:safeUser(existing.rows[0]),after:safeUser(result.rows[0])})]);
    if(!ativo) await client.query('DELETE FROM platform_sessions WHERE user_id=$1',[req.params.id]);
    await client.query('COMMIT');res.json(safeUser(result.rows[0]));
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
});
