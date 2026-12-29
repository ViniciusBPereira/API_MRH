import {compartilhada,solicitar} from '../regulatorio/sessao-central.js';
import {emPareamento} from '../regulatorio/sala-outlook.js';

// As listas têm CPF. Ficam só na memória, até a tela de quem pediu recebê-las, por no máximo 5 minutos.
let busca=null;

const perfilLocal=()=>process.env.NODE_ENV==='development'&&process.env.ASO_PERFIL_LOCAL;

async function consultar(aoAvancar){
  if(!compartilhada()){
    if(perfilLocal())return (await import('../../../dev/smartvc-local.js')).buscarNoPerfil(perfilLocal(),aoAvancar);
    if(process.env.NODE_ENV==='development'&&process.env.ASO_SESSAO_LOCAL)
      return (await import('../../../dev/smartvc-local.js')).buscarLocal(process.env.ASO_SESSAO_LOCAL,{aoAvancar});
    return {estado:'erro',mensagem:'A busca exige o navegador compartilhado do servidor.'};
  }
  if(await emPareamento())return {estado:'erro',mensagem:'A sala de login está aberta. Finalize o login e tente de novo.'};
  return solicitar('smartvc');
}
let buscar=consultar;
export function definirBuscaParaTeste(funcao){buscar=funcao??consultar;}

export function iniciarBusca(dono){
  if(busca?.estado==='buscando')return false;
  clearTimeout(busca?.timer);
  const atual=busca={dono,estado:'buscando',etapa:0};
  atual.trabalho=(async()=>{
    let r;
    try{r=await buscar(etapa=>{atual.etapa=etapa;});}
    catch(e){
      console.error('[ASOs] SmartVC:',e.code||e.name);
      r={estado:'erro',mensagem:['ENOENT','ECONNREFUSED','EACCES'].includes(e.code)?
        'O serviço outlook-login está indisponível.':'A busca no SmartVC foi interrompida. Tente de novo.'};
    }
    atual.estado=r.estado==='ok'?'pronto':'erro';
    if(r.estado==='ok')atual.listas={vencidos:r.vencidos,aVencer:r.aVencer};
    else atual.mensagem=r.mensagem;
    atual.timer=setTimeout(()=>{if(busca===atual)busca=null;},300000);
    atual.timer.unref();
  })();
  return true;
}

export async function lerBusca(dono){
  if(!busca)return {estado:'livre'};
  if(busca.dono!==dono)return {estado:busca.estado==='buscando'?'ocupado':'livre'};
  const {estado,mensagem,listas,timer}=busca;
  if(estado==='buscando'){
    // No servidor, quem sabe a etapa é o serviço do navegador.
    const atual=busca;
    if(compartilhada())atual.etapa=(await solicitar('smartvc-etapa').catch(()=>null))?.etapa??atual.etapa;
    return {estado,etapa:atual.etapa};
  }
  clearTimeout(timer);
  busca=null;
  return {estado,mensagem,listas};
}

async function entregarSessao(itens){
  if(!compartilhada()&&perfilLocal())return (await import('../../../dev/smartvc-local.js')).entrarNoPerfil(perfilLocal(),itens);
  if(!compartilhada())return {estado:'erro',mensagem:'O login só pode ser enviado ao navegador compartilhado do servidor.'};
  if(await emPareamento())return {estado:'erro',mensagem:'A sala de login está aberta. Feche a sala e tente de novo.'};
  return solicitar('smartvc-sessao',{itens});
}
let entregar=entregarSessao;
export function definirSessaoParaTeste(funcao){entregar=funcao??entregarSessao;}

// A sessão vale como uma senha: só passa por aqui, sem ir para o banco nem para os logs.
export async function enviarSessao(itens){
  if(busca?.estado==='buscando')return {estado:'erro',mensagem:'Há uma busca em andamento. Espere terminar e tente de novo.'};
  try{return await entregar(itens);}
  catch(e){
    console.error('[ASOs] login do SmartVC:',e.code||e.name);
    return {estado:'erro',mensagem:'O navegador do servidor não respondeu. Tente de novo.'};
  }
}
export const aguardarBusca=()=>busca?.trabalho;
