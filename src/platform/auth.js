import jwt from 'jsonwebtoken';
import pool from '../config/db.js';
import { hasPermission } from './catalog.js';

export const safeUser = ({ senha_hash, ...user }) => user;
export async function authenticate(req, res, next) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  let claims;
  try { claims = jwt.verify(token || '', process.env.JWT_SECRET, { algorithms: ['HS256'], issuer: 'qualidade-platform', audience: 'qualidade-web' }); }
  catch { return res.status(401).json({ mensagem: 'Sua sessão expirou. Entre novamente.' }); }
  try {
    const result = await pool.query(`SELECT u.* FROM platform_users u JOIN platform_sessions s ON s.user_id=u.id
      WHERE u.id=$1 AND s.id=$2 AND u.ativo=true AND s.expires_at>now()`, [claims.sub, claims.jti]);
    if (!result.rows[0]) return res.status(401).json({ mensagem: 'Sessão inválida ou conta desativada.' });
    req.user = safeUser(result.rows[0]); req.sessionId = claims.jti; next();
  } catch (error) { next(error); }
}
export const permit = (app, feature = 'view') => (req, res, next) => hasPermission(req.user, app, feature)
  ? next() : res.status(403).json({ mensagem: 'Você não tem permissão para esta funcionalidade.' });
export const adminOnly = (req, res, next) => req.user?.role === 'admin'
  ? next() : res.status(403).json({ mensagem: 'Acesso exclusivo de administradores.' });
