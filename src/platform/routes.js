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
  if(!valid || !user?.ativo || user.excluido_em) return fail(res,401,'E-mail, senha ou acesso inválidos.');
  let hash=user.senha_hash;
  if(user.senha_temporaria_ate){
    if(new Date(user.senha_temporaria_ate)<=new Date())return fail(res,401,'Senha temporária vencida. Peça uma nova ao administrador.');
    const nova=req.body.novaSenha;
    if(nova===undefined)return res.status(409).json({trocarSenha:true,mensagem:'Crie sua senha pessoal para continuar.'});
    if(!passwordValid(nova)||nova===senha)return fail(res,400,'Escolha uma senha diferente da temporária, com pelo menos 12 caracteres e até 72 bytes.');
    hash=await bcrypt.hash(nova,12);
  }
  const sid=randomUUID(), duracao=req.body.lembrar===true?30*24*3600:8*3600;
  // A troca e a sessão são atômicas. Um reset concorrente invalida a leitura anterior.
  const {rows:[conta]}=await pool.query(`WITH acesso AS (
    UPDATE platform_users SET ultimo_login=now(),senha_hash=$4,senha_temporaria_ate=NULL
    WHERE id=$1 AND senha_hash=$2 AND ativo AND excluido_em IS NULL
      AND (senha_temporaria_ate IS NULL OR senha_temporaria_ate>now())
    RETURNING *
  ), sessao AS (
    INSERT INTO platform_sessions(id,user_id,expires_at)
      SELECT $3,id,now()+$5::int*interval '1 second' FROM acesso
  ) SELECT * FROM acesso`,[user.id,user.senha_hash,sid,hash,duracao]);
  if(!conta)return fail(res,401,'A conta mudou. Entre novamente.');
  const token=jwt.sign({},process.env.JWT_SECRET,{algorithm:'HS256',subject:user.id,jwtid:sid,issuer:'qualidade-platform',audience:'qualidade-web',expiresIn:duracao});
  res.json({ token, usuario:safeUser(conta) });
});
router.use(authenticate);
router.get('/auth/me',(req,res)=>res.json({usuario:req.user,applications}));
router.post('/auth/logout',async(req,res)=>{await pool.query('DELETE FROM platform_sessions WHERE id=$1',[req.sessionId]);res.sendStatus(204);});
router.post('/auth/password',async(req,res)=>{
  if(!passwordValid(req.body.senha) || typeof req.body.atual!=='string') return fail(res,400,'Informe a senha atual e uma nova senha de 12 a 72 bytes.');
  const {rows}=await pool.query('SELECT senha_hash FROM platform_users WHERE id=$1',[req.user.id]);
  if(!await bcrypt.compare(req.body.atual,rows[0].senha_hash)) return fail(res,400,'Senha atual inválida.');
  const client=await pool.connect();
  try {await client.query('BEGIN');const alterada=await client.query('UPDATE platform_users SET senha_hash=$1 WHERE id=$2 AND senha_hash=$3 AND ativo AND senha_temporaria_ate IS NULL',[await bcrypt.hash(req.body.senha,12),req.user.id,rows[0].senha_hash]);if(!alterada.rowCount){await client.query('ROLLBACK');return fail(res,409,'A conta mudou. Entre novamente.');}await client.query('DELETE FROM platform_sessions WHERE user_id=$1',[req.user.id]);await client.query('COMMIT');res.sendStatus(204);}
  catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
});
router.get('/admin/users',adminOnly,async(req,res)=>{
  const {rows}=await pool.query('SELECT id,nome,email,role,ativo,cr,crs,permissions,created_at,ultimo_login FROM platform_users WHERE excluido_em IS NULL AND id<>$1 ORDER BY created_at DESC',[automacao]);
  res.json({users:rows,applications});
});
router.get('/admin/audit',adminOnly,async(req,res)=>{
  const {rows}=await pool.query(`SELECT a.*,u.nome AS actor FROM platform_audit a LEFT JOIN platform_users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 100`);res.json(rows);
});
const automacao='cca459c9-6ee5-44c6-acbe-55e0b053dc7c';
async function administrarConta(req,res){
  const id=req.params.id.toLowerCase(),excluir=req.method==='DELETE';
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))return fail(res,400,'Conta inválida.');
  if(id===req.user.id||id===automacao)return fail(res,400,'Esta ação não está disponível para a própria conta ou para a automação.');
  const {senhaAdmin,temporaria,email}=req.body||{};
  if(typeof senhaAdmin!=='string'||Buffer.byteLength(senhaAdmin)>72)return fail(res,400,'Confirme sua senha de administrador.');
  if(!excluir&&!passwordValid(temporaria))return fail(res,400,'Use pelo menos 12 caracteres e até 72 bytes na senha temporária.');
  const {rows:[ator]}=await pool.query("SELECT senha_hash FROM platform_users WHERE id=$1 AND ativo AND role='admin'",[req.user.id]);
  if(!ator||!await bcrypt.compare(senhaAdmin,ator.senha_hash))return fail(res,403,'Senha de administrador inválida.');
  if(!excluir&&temporaria===senhaAdmin)return fail(res,400,'Não use sua própria senha como senha temporária.');
  const hash=excluir?null:await bcrypt.hash(temporaria,12);
  const db=await pool.connect();
  try{
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(701902)');
    const admin=await db.query(`SELECT 1 FROM platform_users u JOIN platform_sessions s ON s.user_id=u.id
      WHERE u.id=$1 AND u.ativo AND u.role='admin' AND u.senha_hash=$2 AND s.id=$3 AND s.expires_at>now() FOR UPDATE OF u`,
      [req.user.id,ator.senha_hash,req.sessionId]);
    if(!admin.rowCount){await db.query('ROLLBACK');return fail(res,403,'Acesso administrativo revogado.');}
    const {rows:[alvo]}=await db.query('SELECT email FROM platform_users WHERE id=$1 AND excluido_em IS NULL FOR UPDATE',[id]);
    if(!alvo){await db.query('ROLLBACK');return fail(res,404,'Cadastro não encontrado.');}
    if(emailOf(email)!==alvo.email.toLowerCase()){await db.query('ROLLBACK');return fail(res,400,'O e-mail de confirmação não corresponde ao cadastro.');}
    if(excluir){
      // Mantém a chave das referências históricas sem permitir a reativação da conta.
      await db.query(`UPDATE platform_users SET excluido_em=now(),ativo=false,role='user',permissions='{}',
        cr=NULL,crs='{}',senha_hash='login-desabilitado',senha_temporaria_ate=NULL,
        nome='Conta excluída',email='excluido-'||id::text WHERE id=$1`,[id]);
    }else{
      await db.query("UPDATE platform_users SET senha_hash=$1,senha_temporaria_ate=now()+interval '24 hours' WHERE id=$2",[hash,id]);
    }
    await db.query('DELETE FROM platform_sessions WHERE user_id=$1',[id]);
    await db.query('INSERT INTO platform_audit(actor_id,action,target_id,details) VALUES($1,$2,$3,$4)',
      [req.user.id,excluir?'user.deleted':'user.password.reset',id,JSON.stringify({email:alvo.email})]);
    await db.query('COMMIT');
    res.sendStatus(204);
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
router.post('/admin/users/:id/reset-password',adminOnly,throttle,administrarConta);
router.delete('/admin/users/:id',adminOnly,throttle,administrarConta);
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
    const existing=await client.query('SELECT * FROM platform_users WHERE id=$1 AND excluido_em IS NULL AND id<>$2 FOR UPDATE',[req.params.id,automacao]);
    if(!existing.rowCount){await client.query('ROLLBACK');return fail(res,404,'Usuário não encontrado.');}
    if(req.params.id.toLowerCase()===req.user.id && (!ativo || role!=='admin')){await client.query('ROLLBACK');return fail(res,400,'Você não pode remover seu próprio acesso administrativo.');}
    const result=await client.query('UPDATE platform_users SET role=$1,ativo=$2,cr=$3,crs=$6,permissions=$4 WHERE id=$5 RETURNING *',[role,ativo,crs[0] ?? null,JSON.stringify(permissions),req.params.id,crs]);
    await client.query(`INSERT INTO platform_audit(actor_id,action,target_id,details) VALUES($1,'user.access.updated',$2,$3)`,[req.user.id,req.params.id,JSON.stringify({before:safeUser(existing.rows[0]),after:safeUser(result.rows[0])})]);
    if(!ativo) await client.query('DELETE FROM platform_sessions WHERE user_id=$1',[req.params.id]);
    await client.query('COMMIT');res.json(safeUser(result.rows[0]));
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
});
