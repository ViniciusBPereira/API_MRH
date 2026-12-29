// Somente na cópia local: usa a sessão do SmartVC salva pelo robô em Python neste computador.
import {readFile,rename,writeFile} from 'node:fs/promises';
import puppeteer from 'puppeteer';
import {entrarComSessao,exportarSmartVC,urlSmartVC} from '../src/modules/asos/smartvc-navegador.js';

// Imita o navegador do servidor: um perfil próprio, que começa vazio e só entra com o login enviado pela tela.
async function noPerfil(perfil,fn){
  const browser=await puppeteer.launch({headless:true,channel:'chrome',userDataDir:perfil});
  try{return {estado:'ok',...await fn(await browser.newPage())};}
  catch(e){
    if(e.code==='LOGIN_SMARTVC')return {estado:'erro',mensagem:e.message.includes('aceitou')?
      'O SmartVC não aceitou este login no servidor. O login anterior foi mantido.':
      'O SmartVC pediu login. Entre no SmartVC no seu computador e envie o arquivo em "Login do SmartVC", nesta página.'};
    if(e.code==='SMARTVC')return {estado:'erro',mensagem:e.message};
    throw e;
  }finally{await browser.close();}
}
export const entrarNoPerfil=(perfil,itens)=>noPerfil(perfil,page=>entrarComSessao(page,itens));
export const buscarNoPerfil=(perfil,aoAvancar)=>noPerfil(perfil,page=>exportarSmartVC(page,aoAvancar));

export async function buscarLocal(arquivo,{headless=true,args=[],preparar,aoAvancar}={}){
  const sessao=JSON.parse(await readFile(arquivo,'utf8'));
  const origem=new URL(urlSmartVC).origin,dados=sessao.origins.find(o=>o.origin===origem);
  if(!dados)return {estado:'erro',mensagem:'Não há sessão do SmartVC salva neste computador.'};
  const browser=await puppeteer.launch({headless,args,channel:'chrome'});
  try{
    const page=await browser.newPage();
    const {identifier}=await page.evaluateOnNewDocument((o,itens)=>{
      if(location.origin===o&&!sessionStorage.getItem('__aso')){
        sessionStorage.setItem('__aso','1');
        for(const {name,value} of itens)localStorage.setItem(name,value);
      }
    },origem,dados.localStorage);
    await preparar?.(browser);
    try{return {estado:'ok',...await exportarSmartVC(page,aoAvancar)};}
    finally{
      await page.removeScriptToEvaluateOnNewDocument(identifier);
      // O SmartVC pode renovar a chave durante o uso. Guarde a nova, se ainda estiver logado.
      const atual=await page.evaluate(()=>Object.entries(localStorage).map(([name,value])=>({name,value}))).catch(()=>[]);
      if(atual.some(i=>i.name==='refreshToken'&&i.value)){
        dados.localStorage=atual;
        await writeFile(arquivo+'.tmp',JSON.stringify(sessao),{mode:0o600});
        await rename(arquivo+'.tmp',arquivo);
      }
    }
  }catch(e){
    if(['LOGIN_SMARTVC','SMARTVC'].includes(e.code))return {estado:'erro',mensagem:e.message};
    throw e;
  }finally{await browser.close();}
}
