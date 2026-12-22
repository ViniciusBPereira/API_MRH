import {importar} from './portal.js';
import {sincronizarPortal} from './servidor.js';

const local=new Intl.DateTimeFormat('sv-SE',{
  timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'
});

export function periodoDiario(agora){
  const {year,month,day,hour}=Object.fromEntries(local.formatToParts(agora).map(p=>[p.type,p.value]));
  if(Number(hour)<6)return null;
  const ate=year+'-'+month+'-'+day;
  const de=new Date(Date.parse(ate)-29*86400000).toISOString().slice(0,10);
  return {de,ate};
}

export async function executarDiaria(pool,periodo,consultar=sincronizarPortal){
  const dia=periodo.ate;
  // Reserva compartilhada pelas réplicas. Uma interrupção abrupta libera a
  // reserva após 10 min, acima do limite de dois minutos do navegador.
  const reserva=await pool.query(`INSERT INTO rh_agenda(dia) VALUES($1)
    ON CONFLICT (dia) DO UPDATE SET inicio=now()
    WHERE rh_agenda.estado='executando' AND rh_agenda.inicio<now()-interval '10 minutes'
    RETURNING dia`,[dia]);
  if(!reserva.rowCount){
    const {rows:[registro]}=await pool.query('SELECT estado FROM rh_agenda WHERE dia=$1',[dia]);
    return registro && registro.estado!=='executando'?'finalizada':'ocupada';
  }
  try{
    const lista=await consultar(periodo);
    // Mesmo uma consulta sem rescisões conclui o dia.
    const resumo=await importar(pool,lista,null,'Automática',dia);
    console.log('[RH] Sincronização diária concluída',dia,'recebidas',resumo.recebidas,'gravadas',resumo.gravadas);
    return 'finalizada';
  }catch(e){
    // O limitador local recusa a chamada antes de abrir o Portal se houver uma consulta manual.
    if(e.statusRh===429){
      await pool.query("DELETE FROM rh_agenda WHERE dia=$1 AND estado='executando'",[dia]);
      return 'ocupada';
    }
    await pool.query("UPDATE rh_agenda SET estado='falha',fim=now() WHERE dia=$1 AND estado='executando'",[dia]);
    throw e;
  }
}

export function iniciarAgendaRH(pool){
  if(!process.env.RH_PORTAL_USUARIO||!process.env.RH_PORTAL_SENHA){
    console.warn('[RH] Sincronização diária inativa. Configure as credenciais do Portal.');
    return async()=>{};
  }
  let trabalho,finalizado;
  function verificar(){
    const periodo=periodoDiario(new Date());
    if(!periodo||trabalho||periodo.ate===finalizado)return;
    trabalho=executarDiaria(pool,periodo).then(resultado=>{
      if(resultado==='finalizada')finalizado=periodo.ate;
    }).catch(e=>console.error('[RH] Falha na sincronização diária',periodo.ate,e.statusRh?e.message:e.code||e.name))
      .finally(()=>{trabalho=null;});
  }
  const timer=setInterval(verificar,60000);
  verificar();
  return async()=>{clearInterval(timer);await trabalho;};
}
