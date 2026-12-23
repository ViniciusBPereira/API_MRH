// Executado somente no editor do Outlook com conta e destinatário já verificados.
// O arquivo permanece em memória. Não depende de um seletor de arquivos do sistema.
export async function anexarPdf(page,editor,pdf){
  if(!/^SSMA-\d+-[a-f0-9]{12}\.pdf$/.test(pdf?.nome||'')||
    typeof pdf.base64!=='string'||pdf.base64.length>3500000||!pdf.base64.startsWith('JVBERi0'))
    throw Object.assign(Error('PDF inválido'),{code:'ANEXO_SSMA'});
  try{await anexarArquivo(page,editor,{...pdf,tipo:'application/pdf'});}
  catch{throw Object.assign(Error('O Outlook não concluiu o anexo do PDF.'),{code:'ANEXO_SSMA'});}
}

export async function anexarArquivo(page,editor,arquivo){
  try{
    await editor.evaluate((corpo,{nome,base64,tipo})=>{
      const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
      const dados=new DataTransfer();
      dados.items.add(new File([bytes],nome,{type:tipo}));
      const entradas=[...document.querySelectorAll('input[type="file"]:not([disabled])')].filter(el=>
        !el.hasAttribute('directory')&&!el.hasAttribute('webkitdirectory')&&
        (!el.accept||el.accept.includes('*/*')||el.accept.toLowerCase().includes(nome.split('.').pop())||el.accept.includes(tipo)));
      if(entradas.length===1){
        entradas[0].files=dados.files;
        entradas[0].dispatchEvent(new Event('input',{bubbles:true}));
        entradas[0].dispatchEvent(new Event('change',{bubbles:true}));
        return;
      }
      const rect=corpo.getBoundingClientRect();
      const opcoes={bubbles:true,cancelable:true,dataTransfer:dados,
        clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2};
      for(const tipo of ['dragenter','dragover','drop']){
        const alvo=document.elementFromPoint(opcoes.clientX,opcoes.clientY)||corpo;
        alvo.dispatchEvent(new DragEvent(tipo,opcoes));
      }
    },arquivo);
    await page.waitForFunction(anexoPronto,{timeout:25000,polling:200},arquivo.nome);
    await new Promise(resolve=>setTimeout(resolve,600));
    if(!await page.evaluate(anexoPronto,arquivo.nome))throw Error();
  }catch{throw Object.assign(Error('O Outlook não concluiu o anexo.'),{code:'ANEXO'});}
}

export function anexoPronto(nome){
  const visivel=el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
  if([...document.querySelectorAll('[role="alert"],[role="status"]')].some(el=>visivel(el)&&
    /unable to attach|não foi possível anexar|falha ao (carregar|anexar)|upload failed|error attaching/i.test(el.innerText)))return false;
  const campos=[...document.querySelectorAll('[aria-label],[title],span,div,a,button')];
  return campos.some(el=>{
    if(el.closest('[contenteditable=true]')||!visivel(el))return false;
    if(![el.title,el.getAttribute('aria-label'),el.childElementCount===0?el.textContent:''].some(v=>v?.includes(nome)))return false;
    const bloco=el.closest('[role="listitem"],[data-testid*="attachment" i],[role="group"]')||el.parentElement;
    return bloco&&![...bloco.querySelectorAll('progress,[role="progressbar"],[aria-busy=true]')].some(visivel)&&
      !/uploading|carregando|anexando|falha ao|failed to/i.test(bloco.innerText);
  });
}
