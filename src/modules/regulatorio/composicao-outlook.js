// Executada dentro da aba pelo Puppeteer. Nunca confirma destinatários pela URL ou pelo corpo.
export function conferirComposicao({assuntoCampo,corpoCampo,destino,assunto,texto,trechos,diagnostico=false,rastrear=false}){
  const normalizar=v=>String(v||'').replace(/[\u200b-\u200f\ufeff]/g,'').replace(/\s+/g,' ').trim().toLowerCase();
  const visivel=el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
  const assuntos=[...document.querySelectorAll(assuntoCampo)].filter(el=>el.value===assunto&&visivel(el));
  if(assuntos.length!==1)return 'assunto';
  const assuntoEl=assuntos[0];
  const corpos=[...document.querySelectorAll(corpoCampo)].filter(visivel);
  if(corpos.length!==1)return 'corpo';
  const corpo=corpos[0],conteudo=normalizar(corpo.innerText);
  if(!diagnostico&&(trechos?!trechos.every(t=>conteudo.includes(normalizar(t))):conteudo!==normalizar(texto)))return 'corpo';

  const rotulo=el=>normalizar(el.getAttribute('aria-label')||[...(el.getAttribute('aria-labelledby')||'').split(/\s+/)]
    .map(id=>document.getElementById(id)?.innerText).join(' ').trim()||el.placeholder||el.title);
  const campos=raiz=>[...raiz.querySelectorAll('[contenteditable="true"],input,[role="combobox"],[role="textbox"]')]
    .filter(el=>!corpo.contains(el)&&el!==assuntoEl&&visivel(el)&&/^(para|to|cc|bcc|cco)(?:$|[\s:,])/.test(rotulo(el)));
  let formulario=assuntoEl.parentElement;
  while(formulario&&formulario!==document.body&&(!formulario.contains(corpo)||!campos(formulario).length)){
    formulario=formulario.parentElement;
  }
  if(!formulario||formulario===document.body)return 'destinatário (campo Para não localizado)';
  const entradas=campos(formulario).filter(el=>!campos(el).length);
  const para=entradas.filter(el=>/^(para|to)(?:$|[\s:,])/.test(rotulo(el)));
  if(para.length!==1)return 'destinatário (campo Para ausente ou ambíguo)';
  const contato='._Entity,[data-email],[data-email-address],[data-smtp-address],[data-smtpaddress],[data-address],[data-upn],[role="listitem"],[role="option"],[data-testid*="persona" i],a[href^="mailto:" i]';
  const esperado=normalizar(destino);
  // Os dados brutos e o mapa de endereços só existem dentro desta avaliação.
  const ids=new Map(),fontes=[],vistos=new Set();
  const registrar=(email,el,origem,linha,itens)=>{
    if(!ids.has(email))ids.set(email,ids.size+1);
    if(fontes.length>=24)return;
    const tipo=email===esperado?'esperado':
      email.endsWith(esperado)?'prefixo-extra':email.startsWith(esperado)?'sufixo-extra':
      email.split('@')[0]===esperado.split('@')[0]?'dominio-diferente':
      email.split('@')[1]===esperado.split('@')[1]?'mesmo-dominio':'outro';
    const papel=el.matches('[role="option"]')?'opcao':el.matches('[role="listitem"]')?'item':
      el.matches('[data-testid*="avatar" i]')?'avatar':el.matches('[data-testid*="presence" i]')?'presenca':
      el.matches('input,[contenteditable="true"]')?'entrada':el.matches('button,[role="button"]')?'botao':'elemento';
    const caminho=[];
    for(let no=el;no&&no!==linha&&caminho.length<8;no=no.parentElement){
      caminho.unshift([...no.parentElement.children].indexOf(no));
    }
    const fonte={id:ids.get(email),tipo,origem,papel,visivel:visivel(el),
      contato:itens.findIndex(item=>item.contains(el))+1,caminho};
    const chave=JSON.stringify(fonte);
    if(!vistos.has(chave)){fontes.push(fonte);vistos.add(chave);}
  };
  const presenca=/^(?:offline|online|ausente|disponível|disponivel|ocupado|invisível|indisponível|available|unavailable|busy|away|invisible|presença|presence)$/u;
  const extrair=valor=>(normalizar(valor).match(/[^\s<>():,;"@]+@[^\s<>():,;"@]+\.[^\s<>():,;"@]+/g)||[])
    .map(v=>v.replace(/\.$/,''));
  const rotulos=[];
  const enderecos=(linha,itens)=>{
    const encontrados=new Set();
    function coletar(valor,el,origem){
      const emails=extrair(valor);
      for(const email of emails){
        // Só trate a presença como decoração quando o mesmo elemento
        // identifica o destino por endereço explícito entre < > e, no aria-label, texto visível.
        if((origem==='aria-label'||origem==='title')&&email!==esperado&&email.endsWith(esperado)){
          const prefixo=email.slice(0,-esperado.length);
          const status=presenca.test(prefixo)||['do not disturb','out of office','não incomodar','fora do escritório','em reunião'].some(v=>normalizar(valor).startsWith(v+esperado));
          const duplicado=emails.length===2&&emails.includes(esperado);
          const textoVisivel=Boolean(visivel(el))&&extrair(el.innerText).includes(esperado);
          const rotulo=normalizar(valor);
          const explicito=rotulo.includes('<'+esperado+'>');
          const junto=rotulo.startsWith(email)||rotulo.includes(' '+email);
          const separador=rotulo.slice(rotulo.indexOf(email)+email.length,rotulo.indexOf('<'+esperado+'>'));
          const decorativo=status&&duplicado&&(textoVisivel||origem==='title')&&explicito&&junto&&
            rotulo.indexOf(email)<rotulo.indexOf('<'+esperado+'>')&&/^\s*$/.test(separador);
          if((diagnostico||rastrear)&&itens&&rotulos.length<8)rotulos.push({
            origem,status,duplicado,textoVisivel,explicito,decorativo,
            separacao:/^\s*$/.test(separador)?'espaco':/^[,;]\s*$/.test(separador)?'lista':'outra'
          });
          if(decorativo)continue;
        }
        encontrados.add(email);
        if((diagnostico||rastrear)&&itens)registrar(email,el,origem,linha,itens);
      }
    }
    const walker=document.createTreeWalker(linha,NodeFilter.SHOW_TEXT);
    for(let no=walker.nextNode();no;no=walker.nextNode()){
      if(visivel(no.parentElement))coletar(no.nodeValue,no.parentElement,'texto');
    }
    for(const el of [linha,...linha.querySelectorAll('[aria-label],[title],[aria-describedby],'+contato)]){
      for(const attr of ['aria-label','title','data-email','data-email-address','data-smtp-address','data-smtpaddress','data-address','data-upn']){
        coletar(el.getAttribute(attr),el,attr);
      }
      if(el.matches('a[href^="mailto:" i]'))coletar(el.getAttribute('href').slice(7).split('?')[0],el,'mailto');
      for(const id of (el.getAttribute('aria-describedby')||'').split(/\s+/)){
        const alvo=document.getElementById(id);
        if(alvo?.role==='tooltip')coletar(alvo.textContent,el,'tooltip');
      }
    }
    return encontrados;
  };
  function linhaDe(campo){
    let linha=campo.parentElement;
    // O chip pode ser irmão da caixa editável ou do seu contêiner.
    for(let n=0;linha&&linha!==formulario&&n<6;n++,linha=linha.parentElement){
      if(linha.contains(assuntoEl)||linha.contains(corpo)||entradas.some(el=>el!==campo&&linha.contains(el)))break;
      if(linha.querySelector('[aria-label^="From:" i],[aria-label^="De:" i]'))break;
      const chips=[...linha.querySelectorAll(contato)].filter(el=>!campo.contains(el)&&!el.contains(campo)&&visivel(el));
      // Avatar, nome e endereço podem representar a mesma pessoa. Um segundo
      // item sem identificação continua impedindo o envio.
      const itens=chips.filter(el=>!chips.some(outro=>outro!==el&&outro.contains(el)));
      const identifica=el=>el.matches('._Entity,[role="listitem"],[role="option"]');
      const contatos=itens.filter(el=>identifica(el)||!el.matches('[data-testid*="avatar" i],[data-testid*="presence" i]'));
      const ambiguo=contatos.length>1&&contatos.some(el=>!enderecos(el).size);
      const emails=enderecos(linha,campo===para[0]?itens:null);
      if(emails.size||contatos.length)return {emails,quantidade:contatos.length,ambiguo,nivel:n+1};
    }
    return {emails:new Set(),quantidade:0};
  }
  // O Outlook pode colocar o contato já resolvido dentro do editor Para.
  // Separe somente um contato comprovado, sem alterar o DOM ou o texto digitado.
  function entrada(campo){
    const bruto=normalizar(campo.value||campo.innerText);
    const base={pendente:Boolean(bruto),entradaExata:bruto===esperado,contatoInterno:false};
    if(!bruto||campo.matches('input,textarea'))return base;
    const internos=[...campo.querySelectorAll('[contenteditable="false"],'+contato)]
      .filter(el=>visivel(el)&&!el.matches('[data-testid*="avatar" i],[data-testid*="presence" i]'));
    const candidatos=[...campo.querySelectorAll('[aria-label]')].filter(el=>
      visivel(el)&&extrair(el.getAttribute('aria-label')).includes(esperado)&&
      extrair(el.innerText).includes(esperado)&&!el.matches('input,[contenteditable="true"]'));
    const unicos=candidatos.filter(el=>!candidatos.some(outro=>el!==outro&&el.contains(outro)));
    const chip=unicos[0];
    if(unicos.length!==1||internos.some(el=>!el.contains(chip)&&!chip.contains(el))||
      chip.querySelector('input,textarea,[contenteditable="true"]')||
      (!chip.closest('[contenteditable="false"]')&&normalizar(chip.innerText)!==esperado))return base;
    const copia=campo.cloneNode(true);
    copia.querySelectorAll('[aria-label]')[[...campo.querySelectorAll('[aria-label]')].indexOf(chip)].remove();
    const resto=normalizar(copia.textContent);
    return {...base,contatoInterno:true,pendente:Boolean(resto)||Boolean(copia.querySelector('input,textarea'))};
  }
  const resumo=({emails,quantidade,ambiguo,nivel},campo)=>({
    distintos:emails.size,esperado:emails.has(esperado),contatos:quantidade,
    ambiguo:Boolean(ambiguo),...entrada(campo),nivel:nivel||0,fontes,rotulos
  });
  if(diagnostico)return resumo(linhaDe(para[0]),para[0]);
  for(const campo of entradas){
    const resultado=linhaDe(campo);
    const {emails,quantidade,ambiguo}=resultado;
    const {pendente,entradaExata,contatoInterno}=entrada(campo);
    if(campo!==para[0]){
      if(pendente||quantidade||emails.size)return 'cópias';
    }else{
      if(emails.size>1){
        const motivo='destinatário (endereços distintos no campo Para)';
        return rastrear?{motivo,diagnostico:resumo(resultado,campo)}:motivo;
      }
      if(ambiguo)return 'destinatário (mais de um contato, identificação incompleta)';
      if(!emails.size)return 'destinatário (endereço não visível no campo Para)';
      if(!emails.has(esperado)||pendente&&(!entradaExata||contatoInterno)){
        const motivo='destinatário (endereço divergente ou pendente)';
        return rastrear?{motivo,diagnostico:resumo(resultado,campo)}:motivo;
      }
    }
  }
  for(let area=formulario;area&&area!==document.body;area=area.parentElement){
    const envios=[...area.querySelectorAll('button,[role="button"]')].filter(el=>
      /^(enviar|send)(?:(?:\s+|\s*\()(?:ctrl|alt)[^)]*\)?)?$/i.test((el.getAttribute('aria-label')||el.innerText||'').trim())&&
      !el.disabled&&el.getAttribute('aria-disabled')!=='true'&&visivel(el)&&!corpo.contains(el));
    if(envios.length)return envios.length===1?envios[0]:'botão Enviar';
  }
  return 'botão Enviar';
}
