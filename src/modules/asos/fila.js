import pool from '../../config/db.js';
import {criarRascunhoOutlook} from '../regulatorio/outlook-web.js';

let criar=criarRascunhoOutlook,espera=5000;
export function definirCriacaoParaTeste(funcao,ms=5000){criar=funcao??criarRascunhoOutlook;espera=ms;}

// Falha ao ler o remetente acontece antes de escrever a mensagem e costuma ser só daquela janela.
const soDesteItem=r=>r.estado==='parar'&&/^O (campo De|endereço do remetente)/.test(r.mensagem||'');
const chromiumOcupado=r=>r.estado==='ocupado'&&/^Aguarde/.test(r.mensagem||'');
const limiteSeguidos=3;

// Nos dois casos nada foi criado, então repetir é seguro.
async function tentar(dados){
  let r;
  for(let ocupados=0,remetente=0;;){
    try{r=await criar(dados);}
    catch(e){
      console.error('[ASOs] fila:',e.code||e.name);
      return {estado:'erro',semResposta:true,mensagem:'Falha inesperada. Confira os Rascunhos e os Itens Enviados antes de repetir.'};
    }
    if(chromiumOcupado(r)&&++ocupados<6)await new Promise(ok=>setTimeout(ok,espera));
    else if(!(soDesteItem(r)&&++remetente<2))return r;
  }
}

let trabalho=null;
export const trabalhando=()=>Boolean(trabalho);

const gravar=(id,estado,detalhe)=>pool.query(`UPDATE aso_rascunhos SET estado=$2,detalhe=$3,atualizado_em=now(),
  arquivo=CASE WHEN $2 IN ('pronto','sem_para','enviado','incerto') THEN NULL ELSE arquivo END WHERE id=$1`,[id,estado,detalhe]);

// Uma reinicialização no meio da criação deixa o resultado desconhecido. Não repita sozinho, para não duplicar.
export async function liberarInterrompidos(){
  if(trabalho)return;
  await marcarInterrompidos();
}
async function marcarInterrompidos(){
  await pool.query(`UPDATE aso_rascunhos r SET atualizado_em=now(),
    estado=CASE WHEN l.modo='enviar' THEN 'incerto' ELSE 'erro' END,
    detalhe='Interrompido durante a criação. Confira os Rascunhos e os Itens Enviados antes de repetir.'
    FROM aso_lotes l WHERE l.id=r.lote_id AND r.estado='criando'`);
}

// Um lote com aviso está parado ou pausado: só anda depois de Continuar, que limpa o aviso.
async function processar(){
  await marcarInterrompidos();
  let seguidos=[];
  for(;;){
    const {rows:[item]}=await pool.query(`UPDATE aso_rascunhos SET estado='criando',detalhe=NULL,atualizado_em=now()
      WHERE id=(SELECT r.id FROM aso_rascunhos r JOIN aso_lotes l ON l.id=r.lote_id
        WHERE r.estado='pendente' AND l.aviso IS NULL ORDER BY l.criado_em,r.posicao LIMIT 1)
      RETURNING id,lote_id,gerente,email,assunto,texto,arquivo_nome,arquivo,
        (SELECT modo FROM aso_lotes WHERE id=lote_id) AS modo`);
    if(!item)return;
    const r=await tentar({modo:item.modo,destino:item.email,nome:item.gerente,assunto:item.assunto,texto:item.texto,
      planilha:{nome:item.arquivo_nome,base64:Buffer.from(item.arquivo).toString('base64')}});
    if(soDesteItem(r)){
      // Separa este gerente e segue com os outros. Se acontecer com vários seguidos, o problema é da conta.
      seguidos.push(item.id);
      await gravar(item.id,'erro','O Outlook não mostrou o remetente nesta mensagem. Nada foi enviado. Clique em Tentar de novo.');
      if(seguidos.length<limiteSeguidos)continue;
      await pool.query("UPDATE aso_rascunhos SET estado='pendente',detalhe=NULL WHERE id=ANY($1::uuid[]) AND estado='erro' AND arquivo IS NOT NULL",[seguidos]);
      await pool.query('UPDATE aso_lotes SET aviso=$2 WHERE id=$1',[item.lote_id,r.mensagem]);
      return;
    }
    seguidos=[];
    if(r.estado==='rascunho')await gravar(item.id,r.para?'pronto':'sem_para',r.para||r.motivo||'Preencha o destinatário no rascunho.');
    else if(r.estado==='enviado')await gravar(item.id,'enviado',r.para);
    else if(r.estado==='incerto')await gravar(item.id,'incerto','Sem confirmação do envio para '+r.para+'. Confira os Itens Enviados.');
    else if(['parar','ocupado'].includes(r.estado)){
      // Sessão do Outlook indisponível: nada foi criado e os próximos também falhariam.
      await gravar(item.id,'pendente',null);
      await pool.query('UPDATE aso_lotes SET aviso=$2 WHERE id=$1',[item.lote_id,r.mensagem]);
      return;
    }else await gravar(item.id,item.modo==='enviar'&&r.semResposta?'incerto':'erro',r.mensagem);
  }
}

export function iniciarFila(){
  trabalho??=processar().catch(e=>console.error('[ASOs]',e.code||e.name)).finally(()=>{trabalho=null;});
  return trabalho;
}
