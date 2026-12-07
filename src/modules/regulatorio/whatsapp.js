export function configuracaoWhatsApp(env=process.env){
  const {NC_WHATSAPP_TOKEN:token,NC_WHATSAPP_PHONE_ID:id,NC_WHATSAPP_API_VERSION:versao,
    NC_WHATSAPP_TEMPLATE:modelo,NC_WHATSAPP_LANGUAGE:idioma='pt_BR'}=env;
  return token&&/^\d+$/.test(id||'')&&/^v\d+\.\d+$/.test(versao||'')&&/^[a-z0-9_]+$/.test(modelo||'')
    ? {token,id,versao,modelo,idioma} : null;
}

export async function enviarWhatsApp(config,telefone,parametros){
  try{
    const resposta=await fetch(`https://graph.facebook.com/${config.versao}/${config.id}/messages`,{
      method:'POST',
      headers:{Authorization:`Bearer ${config.token}`,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(8000),
      body:JSON.stringify({
        messaging_product:'whatsapp',to:telefone,type:'template',
        template:{name:config.modelo,language:{code:config.idioma},components:[{
          type:'body',parameters:parametros.map(text=>({type:'text',text}))
        }]}
      })
    });
    const dados=await resposta.json();
    if(resposta.ok&&dados.messages?.[0]?.id)return {estado:'Aceito pelo WhatsApp',mensagemId:dados.messages[0].id};
    return {estado:resposta.status<500&&!resposta.ok?'Rejeitado pelo WhatsApp':'Sem confirmação',codigo:dados.error?.code??resposta.status};
  }catch{
    return {estado:'Sem confirmação'};
  }
}
