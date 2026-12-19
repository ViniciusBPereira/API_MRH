let cliente;
let estado='desconectado';
let qr;
let iniciando;

export const webAtivo=()=>process.env.NC_WHATSAPP_WEB==='true';
export const webPronto=()=>webAtivo()&&estado==='pronto';

export function estadoWhatsAppWeb(mostrarQr=false){
  return {ativo:webAtivo(),estado,...(mostrarQr&&estado==='parear'?{qr}:{})};
}

export async function fecharWhatsAppWeb(){
  const atual=cliente;
  cliente=null;
  qr=null;
  estado='desconectado';
  if(atual)await atual.destroy().catch(()=>{});
}

export function iniciarWhatsAppWeb(){
  if(!webAtivo()||iniciando||['iniciando','parear','pronto'].includes(estado))return;
  estado='iniciando';
  iniciando=(async()=>{
    const numero=process.env.NC_WHATSAPP_WEB_NUMBER||'';
    const dataPath=process.env.NC_WHATSAPP_WEB_SESSION;
    if(!/^[1-9]\d{9,14}$/.test(numero)||!dataPath)throw new Error('Configure NC_WHATSAPP_WEB_NUMBER e NC_WHATSAPP_WEB_SESSION.');
    await fecharWhatsAppWeb();
    estado='iniciando';
    const {default:{Client,LocalAuth}}=await import('whatsapp-web.js');
    const {default:QRCode}=await import('qrcode');
    const atual=new Client({
      authStrategy:new LocalAuth({dataPath}),
      qrMaxRetries:10,
      webVersionCache:{type:'none'},
      puppeteer:{
        executablePath:process.env.NC_WHATSAPP_WEB_CHROMIUM||'/usr/bin/chromium',
        headless:true,args:['--no-sandbox','--disable-dev-shm-usage']
      }
    });
    cliente=atual;
    let versaoQr=0;
    atual.on('qr',async codigo=>{
      if(cliente!==atual)return;
      const versao=++versaoQr;
      estado='parear';qr=null;
      const imagem=await QRCode.toDataURL(codigo,{width:360,margin:4}).catch(()=>null);
      if(cliente===atual&&estado==='parear'&&versao===versaoQr)qr=imagem;
    });
    atual.on('authenticated',()=>{if(cliente===atual){qr=null;estado='iniciando';}});
    atual.on('ready',()=>{
      if(cliente!==atual)return;
      if(atual.info?.wid?.user!==numero){
        estado='numero-incorreto';
        void atual.logout().catch(()=>{});
        return;
      }
      qr=null;estado='pronto';
    });
    const desconectar=()=>{
      if(cliente===atual&&estado!=='numero-incorreto'){qr=null;estado='desconectado';}
    };
    atual.on('disconnected',desconectar);
    atual.on('auth_failure',desconectar);
    await atual.initialize();
  })().catch(error=>{
    qr=null;estado='erro';
    console.error('[WhatsApp Web]',error.code||error.name);
  }).finally(()=>{iniciando=null;});
}

export async function gruposWhatsAppWeb(){
  if(!webPronto())return [];
  const chats=await cliente.getChats();
  return chats.filter(chat=>chat.isGroup).map(chat=>({id:chat.id._serialized,nome:chat.name}));
}

export async function enviarWhatsAppWeb(destino,texto){
  if(!webPronto())return {estado:'WhatsApp desconectado'};
  try{
    const conta=cliente.info?.wid;
    const chat=/@g\.us$/.test(destino)?destino:
      destino===conta?.user?conta._serialized:(await cliente.getNumberId(destino))?._serialized;
    if(!chat)return {estado:'Número indisponível no WhatsApp'};
    const mensagem=await cliente.sendMessage(chat,texto,{sendSeen:false});
    return mensagem?.id?{estado:'Enviado pelo WhatsApp Web',mensagemId:mensagem.id._serialized}:{estado:'Sem confirmação'};
  }catch{
    return {estado:'Sem confirmação'};
  }
}
