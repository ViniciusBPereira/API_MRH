import '../src/config/env.js';
import pool from '../src/config/db.js';
import { attachmentPath } from '../src/platform/files.js';
import { existsSync } from 'node:fs';
const required={
 contracts:'id contract client unit business_partner leadership_responsible headcount monitoring_status status_observation created_at updated_at',
 visits:'id contract_id visit_date employees_approached turnover absenteeism he_inefficiency open_positions replacement_days labor_actions warnings enps root_cause evidence overview leadership_score climate_score structure_score customer_score indicator_score pillar_score final_score classification priority executive_opinion diagnosis created_at updated_at',
 tracking:'id contract_id reference_month turnover absenteeism he_inefficiency open_positions replacement_days headcount labor_actions notes created_at updated_at',
 action_plans:'id contract_id description execution_plan indicators responsible due_date status files created_at updated_at',
 punctual_actions:'id contract_id action_date action_description schedule visit_data completion_date status files created_at updated_at',
 corp_rondas:'tarefa_numero cr nome_departamento nome_roteiro nome_cliente nome_guarda numero_dispositivo hora_chegada evento processing_mode_for_alarm remark synced_at',
};
let errors=0;
try{
 const {rows}=await pool.query("SELECT table_schema,table_name,column_name FROM information_schema.columns WHERE table_schema IN ('public','bp','rondas','legado')");
 for(const [table,columns] of Object.entries(required)){
   const missing=columns.split(' ').filter(c=>!rows.some(r=>r.table_name===table&&r.column_name===c));
   if(missing.length){console.error(`ERRO ${table}: faltam colunas ${missing.join(', ')}`);errors++;}
   else console.log(`OK ${table}: schema esperado encontrado.`);
 }
 for(const table of ['usuarios','corp_rondas_usuarios']){
   if(!rows.some(r=>r.table_name===table)){console.log(`INFO ${table}: tabela de contas ausente; nenhuma conta será importada dessa origem.`);continue;}
   const schema=rows.find(r=>r.table_name===table).table_schema;
   const origem=schema==='legado'?'legado.'+table:table;
   const invalid=await pool.query(`SELECT count(*) AS n FROM ${origem} WHERE email IS NULL OR trim(email)='' OR nome IS NULL OR senha_hash IS NULL OR email!~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'`);
   const duplicate=await pool.query(`SELECT count(*) AS n FROM (SELECT lower(trim(email)) FROM ${origem} GROUP BY lower(trim(email)) HAVING count(*)>1) x`);
   if(Number(invalid.rows[0].n)||Number(duplicate.rows[0].n)){console.error(`ERRO ${table}: ${invalid.rows[0].n} contas inválidas; ${duplicate.rows[0].n} e-mails duplicados. Resolva na cópia antes da migração.`);errors++;}
 }
 for(const table of ['action_plans','punctual_actions']){
   if(!rows.some(r=>r.table_name===table&&r.column_name==='files'))continue;
   const result=await pool.query(`SELECT files FROM ${table} WHERE files IS NOT NULL`);let total=0,missing=0;
   for(const record of result.rows){let files=record.files;if(typeof files==='string'){try{files=JSON.parse(files);}catch{files=null;}}
     if(!Array.isArray(files)){errors++;console.error(`ERRO ${table}: coluna files contém valor que não é uma lista.`);continue;}
     for(const file of files){total++;try{if(!existsSync(attachmentPath(file.path)))missing++;}catch{missing++;}}
   }
   console.log(`${table}: ${total} anexos referenciados, ${missing} ausentes ou com caminho inválido.`);if(missing)errors++;
 }
 if(['usuarios','corp_rondas_usuarios'].every(t=>rows.some(r=>r.table_name===t)) && rows.some(r=>r.table_schema==='public'&&r.table_name==='usuarios')){
   const result=await pool.query(`SELECT count(*) AS n FROM usuarios u JOIN corp_rondas_usuarios r
     ON lower(trim(u.email))=lower(trim(r.email))`);
   if(Number(result.rows[0].n)){console.error('ERRO: e-mails compartilhados pelas duas origens. Defina a qual aplicação pertence cada conta na cópia de homologação.');errors++;}
 }
 if(errors)throw new Error(`${errors} verificação(ões) falharam. Não faça a troca de produção.`);
 console.log('Pré-verificação aprovada. Confirme também o JSON da lista de presença e o backup restaurado.');
}catch(e){console.error(e.message);process.exitCode=1;}finally{await pool.end();}
