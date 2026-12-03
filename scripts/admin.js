import '../src/config/env.js';
import pool from '../src/config/db.js';
// Promotes only an existing account. No default password or public bootstrap endpoint.
const email=process.argv[2]?.trim().toLowerCase();
if(!email){console.error('Uso: npm run admin -- email@empresa.com');process.exitCode=1;}
else{
  const client=await pool.connect();
  try{
    await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(701902)');
    const result=await client.query("UPDATE platform_users SET role='admin',ativo=true WHERE email=$1 RETURNING id",[email]);
    if(!result.rowCount) throw new Error('Cadastre a conta primeiro pela tela de cadastro.');
    await client.query("INSERT INTO platform_audit(action,target_id) VALUES('admin.bootstrap',$1)",[result.rows[0].id]);
    await client.query('COMMIT');console.log('Administrador habilitado.');
  }catch(e){await client.query('ROLLBACK');console.error(e.message);process.exitCode=1;}finally{client.release();}
}
await pool.end();
