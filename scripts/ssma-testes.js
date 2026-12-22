import pool from '../src/config/db.js';
import {limparTestes} from '../src/modules/seguranca/limpar-testes.js';
try{
  const args=process.argv.slice(2);
  if(args.length&&!(args.length===1&&args[0]==='--confirmar=2,3'))throw Error('Use sem argumentos para simular ou --confirmar=2,3 para excluir.');
  console.log(await limparTestes(pool,args.length===1));
}catch(e){console.error(e.message);process.exitCode=1;}
finally{await pool.end();}
