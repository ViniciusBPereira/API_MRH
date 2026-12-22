// Executada no Chromium. Identifique a caixa somente no cabeçalho da conta
// ou no campo De do editor, nunca pelo conteúdo, pelo Para ou pelo destinatário do teste.
export function contaAtiva(seletor,controle,esperada){
  const emails=new Set();
  for(const el of document.querySelectorAll(seletor+','+controle)){
    if(!el.getClientRects().length||el.closest('[contenteditable="true"],[role="article"]'))continue;
    const dados=[el.title,el.getAttribute('aria-label'),el.getAttribute('data-email'),el.getAttribute('data-upn')];
    if(el.matches(seletor))dados.push(el.innerText);
    for(const valor of dados){
      for(const email of String(valor||'').match(/[^\s<>():,;"@]+@[^\s<>():,;"@]+\.[^\s<>():,;"@]+/g)||[]){
        emails.add(email.toLowerCase().replace(/\.$/,''));
      }
    }
  }
  return emails.size===1&&emails.has(esperada);
}

export function lerRemetente(seletorCorpo,seletorAssunto){
  const visivel=el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
  const corpos=[...document.querySelectorAll(seletorCorpo)].filter(visivel);
  if(corpos.length!==1)return [];
  const corpo=corpos[0];
  const campos='[contenteditable="true"],[role="textbox"],[role="combobox"],input';
  const rotulo=el=>[el.getAttribute('aria-label'),el.title,el.getAttribute('data-testid'),el.innerText];
  const de=el=>rotulo(el).some(v=>/^(?:de|from)(?:\s*:|\s*$|\s+[^ ]+@)|^from[-_](?:field|label|address|picker|button)$/i.test(v?.trim()||''));
  const emails=new Set();
  function extrair(el){
    const dados=[...rotulo(el),el.value,el.getAttribute('data-email'),el.getAttribute('data-smtp-address'),el.getAttribute('data-address')];
    for(const valor of dados){
      for(const email of String(valor||'').match(/[^\s<>():,;"@]+@[^\s<>():,;"@]+\.[^\s<>():,;"@]+/g)||[]){
        emails.add(email.toLowerCase().replace(/\.$/,''));
      }
    }
  }
  let area=corpo.parentElement;
  while(area&&area!==document.body){
    if(area.querySelector(seletorAssunto)){
      if([...area.querySelectorAll(seletorAssunto)].filter(visivel).length!==1)return [];
      for(const el of area.querySelectorAll('button,label,[role="button"],[aria-label],[data-testid],input')){
        if(!visivel(el)||corpo.contains(el)||el.contains(corpo)||!de(el))continue;
        let linha=el;
        for(let n=0;n<4&&linha&&linha!==area;n++,linha=linha.parentElement){
          if(linha.contains(corpo)||linha.querySelector(seletorAssunto)||
             [...linha.querySelectorAll(campos)].some(c=>c!==el&&!de(c))||
             linha.querySelector('[aria-label="Para" i],[aria-label="To" i],[aria-label="Cc" i],[aria-label="Bcc" i],[aria-label="Cco" i]'))break;
          extrair(linha);
          for(const filho of linha.querySelectorAll('[title],[aria-label],[data-email],[data-address],[data-smtp-address]')){
            if(visivel(filho))extrair(filho);
          }
          if(emails.size)break;
        }
      }
      if(emails.size||area.matches('[role="dialog"]')||
         [...area.querySelectorAll(campos)].some(c=>/^(para|to)(?:\s|:|$)/i.test(c.getAttribute('aria-label')||'')))break;
    }
    area=area.parentElement;
  }
  return [...emails];
}
