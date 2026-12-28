import {abrirEditor,assuntoCampo,corpoCampo,verificarRemetenteNoEditor} from './outlook-web.js';
import {conferirComposicao} from './composicao-outlook.js';
import {anexarArquivo,anexoPronto} from './anexo-ssma.js';

const esperar=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const tipoXlsx='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const campoPara=':is([contenteditable="true"],input):is([aria-label="Para" i],[aria-label="To" i])';

const palavras=v=>new Set((String(v).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[a-z0-9]+/g)||[])
  .filter(p=>!['da','de','do','das','dos','e'].includes(p)));
// Posição da única sugestão que contém todas as palavras do nome. -1: nenhuma. -2: mais de uma pessoa.
export function escolherSugestao(nome,sugestoes){
  const esperadas=[...palavras(nome)];
  if(!esperadas.length)return -1;
  const achadas=sugestoes.flatMap((s,i)=>{const p=palavras(s);return esperadas.every(v=>p.has(v))?[i]:[];});
  return achadas.length===1?achadas[0]:achadas.length?-2:-1;
}

async function limparPara(page,campo){
  await page.keyboard.press('Escape');
  await campo.click();
  await page.keyboard.down('Control');
  await page.keyboard.press('A');
  await page.keyboard.up('Control');
  await page.keyboard.press('Delete');
}

export async function preencherPara(page,nome,intervalo){
  const campo=await page.waitForSelector(campoPara,{visible:true,timeout:12000});
  await campo.click();
  await page.keyboard.type(nome,{delay:20});
  let anterior,procurou=false;
  for(let i=0;i<12;i++){
    await esperar(intervalo);
    const textos=await page.evaluate(()=>[...document.querySelectorAll('[role="option"]')]
      .filter(el=>el.getClientRects().length).map(el=>el.innerText.replace(/\s+/g,' ').trim()));
    const escolhida=escolherSugestao(nome,textos),atual=JSON.stringify(textos);
    // Decide somente quando a lista de sugestões para de mudar.
    if(escolhida!==-1&&atual===anterior){
      if(escolhida===-2)break;
      const opcao=await page.evaluateHandle((n,texto)=>{
        const el=[...document.querySelectorAll('[role="option"]')].filter(e=>e.getClientRects().length)[n];
        return el&&el.innerText.replace(/\s+/g,' ').trim()===texto?el:null;
      },escolhida,textos[escolhida]);
      if(!opcao.asElement()){anterior=undefined;continue;}
      await opcao.asElement().click();
      await esperar(intervalo);
      return textos[escolhida].slice(0,300);
    }
    anterior=atual;
    if(escolhida===-1&&!procurou)procurou=await page.evaluate(()=>{
      const alvo=[...document.querySelectorAll('button,[role="button"],[role="option"],span')].find(el=>el.getClientRects().length&&
        !el.closest('[contenteditable="true"]')&&/^(pesquisar|procurar|search)\b.*(diret[óo]rio|directory)/i.test(el.innerText?.trim()||''));
      alvo?.click();
      return Boolean(alvo);
    });
  }
  await limparPara(page,campo);
  return '';
}

function rascunhoSalvo(){
  return [...document.querySelectorAll('span,div,button')].some(el=>el.childElementCount===0&&el.getClientRects().length&&
    !el.closest('[contenteditable="true"]')&&/rascunho (salvo|guardado)|draft saved/i.test(el.textContent));
}

// O aviso "Rascunho guardado" aparece mesmo quando o Outlook gravou a mensagem sem o corpo.
// Só vale a gravação aceita pelo servidor que leva o texto.
function observarCorpo(page,texto){
  const palavras=texto.match(/[A-Za-z0-9]{5,}/g)||[];
  let gravado=false;
  const ler=async r=>{
    try{
      const pedido=r.request();
      if(gravado||pedido.method()!=='POST'||!r.ok()||!/service\.svc/.test(pedido.url()))return;
      const dados=pedido.postData()??(pedido.hasPostData()?await pedido.fetchPostData():'');
      if(!dados||!palavras.every(p=>dados.includes(p)))return;
      if(!/"ResponseClass":"Error"/.test(await r.text()))gravado=true;
    }catch{/* Resposta descartada pela página: outra gravação confirma. */}
  };
  page.on('response',ler);
  return {gravado:()=>gravado,parar:()=>page.off('response',ler)};
}

async function salvarCorpo(page,editor,corpo,intervalo){
  for(let i=0;i<40&&!corpo.gravado();i++){
    if(i%10===0){
      await editor.focus();
      await page.keyboard.down('Control');
      await page.keyboard.press('s');
      await page.keyboard.up('Control');
    }
    await esperar(intervalo);
  }
  if(!corpo.gravado())throw Object.assign(Error('Texto do rascunho sem confirmação'),{code:'RASCUNHO'});
}

const emailsDe=v=>[...new Set((String(v).toLowerCase().match(/[^\s<>():,;"@]+@[^\s<>():,;"@]+\.[^\s<>():,;"@]+/g)||[]).map(e=>e.replace(/\.$/,'')))];

const ficou=motivo=>({estado:'rascunho',para:'',motivo:'Não enviado: '+motivo+'. A mensagem está nos Rascunhos.'});
// Só clica em Enviar com um único destinatário, comprovado pelo endereço no campo Para. Na dúvida, fica o rascunho.
async function enviar(page,{email,assunto,texto},intervalo){
  let resultado;
  for(let i=0;i<20;i++){
    const alvo=await page.evaluateHandle(conferirComposicao,{assuntoCampo,corpoCampo,destino:email,assunto,texto,trechos:[texto]});
    const botao=alvo.asElement();
    if(botao){
      try{
        await botao.click();
        await page.waitForFunction(()=>[...document.querySelectorAll('[role="alert"],[role="status"],[aria-live]')]
          .some(el=>/\b(message sent|mensagem enviada|e-?mail enviado)\b/i.test(el.innerText||'')),{timeout:20*intervalo});
        return {estado:'enviado',para:email};
      }catch{return {estado:'incerto',para:email};}
    }
    resultado=await alvo.jsonValue();
    await alvo.dispose();
    await esperar(intervalo/4);
  }
  return ficou('o Outlook não confirmou '+(resultado?.motivo||resultado));
}

// Um contato escolhido pelo nome não mostra o endereço no campo Para. Descobre o e-mail para reabrir a mensagem com ele.
async function descobrirEmail(page,{nome,remetente},intervalo){
  const sugestao=await preencherPara(page,nome,intervalo),emails=emailsDe(sugestao);
  if(sugestao)await limparPara(page,await page.waitForSelector(campoPara,{visible:true,timeout:12000}));
  if(emails.length!==1)return {motivo:'não encontrei um único destinatário'};
  // Precisa ser da mesma empresa do remetente.
  if(emails[0].split('@')[1]!==remetente.toLowerCase().split('@')[1])return {motivo:'a pessoa encontrada pelo nome é de outro domínio'};
  return {email:emails[0]};
}

// Prepara a mensagem e espera o Outlook salvar em Rascunhos. Só procura o botão Enviar quando modo é 'enviar'.
export async function criarRascunho(page,{remetente,destino,nome,assunto,texto,planilha,modo},{intervalo=1000}={}){
  if(!/^ASOs - [^\\/:*?"<>|\r\n]{1,120}\.xlsx$/.test(planilha?.nome||'')||typeof planilha.base64!=='string'||
    planilha.base64.length>2900000||!planilha.base64.startsWith('UEsDB'))throw Object.assign(Error('Planilha inválida'),{code:'ANEXO'});
  // O Outlook pode perguntar se deseja sair da mensagem anterior. Sem resposta, a página trava.
  const sair=d=>d.accept().catch(()=>{});
  page.on('dialog',sair);
  try{return await preparar(page,{remetente,destino,nome,assunto,texto,planilha,modo},intervalo);}
  finally{page.off('dialog',sair);}
}

async function preparar(page,{remetente,destino,nome,assunto,texto,planilha,modo},intervalo){
  // Nada foi escrito enquanto o editor não abre: se o Outlook demorar, é seguro tentar mais uma vez.
  const abrir=para=>{
    const uma=()=>abrirEditor(page,{remetente,destino:para||'',assunto});
    return uma().catch(e=>{if(e.name!=='TimeoutError')throw e;return uma();});
  };
  let aberto=await abrir(destino),motivo;
  if(modo==='enviar'&&!destino){
    ({email:destino,motivo}=await descobrirEmail(page,{nome,remetente},intervalo));
    if(destino)aberto=await abrir(destino);
  }
  const {editor,contaConfirmada}=aberto;
  await verificarRemetenteNoEditor(page,remetente,{contaConfirmada});
  const corpo=observarCorpo(page,texto);
  try{return await escrever(page,{editor,corpo,destino,motivo,nome,assunto,texto,planilha,modo},intervalo);}
  finally{corpo.parar();}
}

async function escrever(page,{editor,corpo,destino,motivo,nome,assunto,texto,planilha,modo},intervalo){
  // Escreve antes da assinatura da conta, que é mantida.
  await editor.focus();
  await page.keyboard.down('Control');
  await page.keyboard.press('Home');
  await page.keyboard.up('Control');
  await page.keyboard.sendCharacter(texto);
  const para=destino||(motivo?'':await preencherPara(page,nome,intervalo));
  await anexarArquivo(page,editor,{...planilha,tipo:tipoXlsx});
  await page.waitForFunction(rascunhoSalvo,{timeout:40000,polling:250})
    .catch(()=>{throw Object.assign(Error('Rascunho sem confirmação'),{code:'RASCUNHO'});});
  await salvarCorpo(page,editor,corpo,intervalo);
  await esperar(3*intervalo);
  if(!await page.evaluate(anexoPronto,planilha.nome))throw Object.assign(Error('Anexo ausente'),{code:'ANEXO'});
  if(motivo)return ficou(motivo);
  if(modo==='enviar')return enviar(page,{email:destino,assunto,texto},intervalo);
  return {estado:'rascunho',para};
}
