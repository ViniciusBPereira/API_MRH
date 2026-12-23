import pool from '../../config/db.js';
import {criarRascunhoOutlook} from '../regulatorio/outlook-web.js';

let criar=criarRascunhoOutlook;
export function definirCriacaoParaTeste(funcao){criar=funcao??criarRascunhoOutlook;}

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

async function processar(){
  await marcarInterrompidos();
  for(;;){
    const {rows:[item]}=await pool.query(`UPDATE aso_rascunhos SET estado='criando',detalhe=NULL,atualizado_em=now()
      WHERE id=(SELECT r.id FROM aso_rascunhos r JOIN aso_lotes l ON l.id=r.lote_id
        WHERE r.estado='pendente' ORDER BY l.criado_em,r.posicao LIMIT 1)
      RETURNING id,lote_id,gerente,email,assunto,texto,arquivo_nome,arquivo,
        (SELECT modo FROM aso_lotes WHERE id=lote_id) AS modo`);
    if(!item)return;
    const r=await criar({modo:item.modo,destino:item.email,nome:item.gerente,assunto:item.assunto,texto:item.texto,
      planilha:{nome:item.arquivo_nome,base64:Buffer.from(item.arquivo).toString('base64')}});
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
