const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const seconds=(value,fallback)=>{
 if(value===undefined||value===null||value==='')return fallback;
 if(typeof value!=='string'&&typeof value!=='number')return NaN;
 if(typeof value==='string'&&!value.trim())return fallback;
 return Number(value);
};

export function validateUploadConfig(body={}){
 const errors={};
 const name=typeof body.name==='string'?body.name.trim():'';
 const description=body.description??'';
 const agent_id=typeof body.agent_id==='string'?body.agent_id.trim():'';
 const runtime=body.runtime??'python';
 const entrypoint=typeof body.entrypoint==='string'?body.entrypoint.trim():'';
 const interval_seconds=seconds(body.interval_seconds,0),timeout_seconds=seconds(body.timeout_seconds,3600);
 const internal_schedule=body.internal_schedule==='true'||body.internal_schedule===true;
 if(internal_schedule&&interval_seconds!==0)errors.interval_seconds='A agenda interna exige intervalo externo igual a zero.';
 let args=[];
 if(!name)errors.name='Informe o nome da automação.';
 else if(name.length>160)errors.name='O nome deve ter até 160 caracteres.';
 if(typeof description!=='string'||description.length>2000)errors.description='A descrição deve ter até 2.000 caracteres.';
 if(!uuid.test(agent_id))errors.agent_id='Selecione um executor válido.';
 if(!['python','node'].includes(runtime))errors.runtime='Selecione Python ou Node.js.';
 if(body.entrypoint!==undefined&&typeof body.entrypoint!=='string')errors.entrypoint='Informe um único arquivo inicial.';
 if(!Number.isInteger(interval_seconds)||(interval_seconds!==0&&(interval_seconds<60||interval_seconds>604800)))errors.interval_seconds='Para execução manual, use 0. Para repetir, informe de 60 a 604800 segundos (1 minuto a 7 dias).';
 if(!Number.isInteger(timeout_seconds)||timeout_seconds<30||timeout_seconds>86400)errors.timeout_seconds='O tempo máximo deve ficar entre 30 e 86400 segundos (30 segundos a 24 horas).';
 try{
  if(body.arguments!==undefined&&typeof body.arguments!=='string')throw new Error();
  args=JSON.parse(body.arguments?.trim()||'[]');
  if(!Array.isArray(args)||args.length>30||args.some(v=>typeof v!=='string'||v.length>1000))errors.arguments='Use uma lista JSON com até 30 argumentos de texto, de até 1.000 caracteres cada.';
 }catch{errors.arguments='Argumentos inválidos. Use uma lista JSON de textos, por exemplo ["--modo", "teste"], ou deixe vazio.';}
 return {errors,config:{name,description,agent_id,runtime,entrypoint,arguments:args,interval_seconds,timeout_seconds,internal_schedule}};
}
