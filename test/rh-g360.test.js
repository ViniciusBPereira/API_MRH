import puppeteer from 'puppeteer';
import assert from 'node:assert/strict';
import {abrirContato} from '../src/modules/rh/g360.js';
import test from 'node:test';
for(const estado of ['fechado','parcial','aberto','duplo','direto'])test('RH • menu '+estado+', homônimos, lupa e telefone G360',{skip:!process.env.TEST_RH_CHROMIUM},async()=>{
const browser=await puppeteer.launch({headless:true,executablePath:process.env.TEST_RH_CHROMIUM,args:['--disable-background-networking']});
try{
 const p=await browser.newPage();
 await p.setRequestInterception(true);
 p.on('request',async req=>{
  const u=new URL(req.url());
  const tela=body=>req.respond({status:200,contentType:'text/html; charset=utf-8',body});
  if(u.pathname==='/GPS/Home'&&estado==='direto')return tela('<div>Sem menu</div>');
  if(u.pathname==='/GPS/Home')return tela(`<iframe src="/Menu"></iframe><iframe name="resultado"></iframe>`);
  if(u.pathname==='/Menu')return tela(`<div class="x-tree-node-el ${estado==='fechado'?'':'x-tree-node-expanded'}">
    <button class="x-tree-ec-icon" onclick="document.getElementById('docs').hidden=!document.getElementById('docs').hidden"></button>
    <a><span>Gestão de Pessoas</span></a></div>
    <section id="docs" ${estado==='fechado'?'hidden':''}>
      <table><tr><td class="x-tree-cell-inner"><button class="x-tree-expander" onmousedown="if(event.isTrusted && '${estado}'!=='duplo')setTimeout(()=>document.getElementById('opcoes').hidden=false,500)"></button>
      <span class="x-tree-node-text " ondblclick="document.getElementById('opcoes').hidden=false">4. Documentos e Contratos</span></td></tr></table>
      <div id="opcoes" ${estado==='aberto'?'':'hidden'}>
        <span class="x-tree-node-text" onclick="location.href='/erro'">4.1 - Card - Gestão do Colaborador</span>
        <div class="x-tree-cell-inner"><span class="x-tree-node-text" onclick="parent.frames.resultado.location.href='/Busca'">4.1 Buscar Usuário por Nome ou CPF</span></div>
      </div>
    </section>`);
  if(u.pathname==='/Busca'||(estado==='direto'&&req.method()==='GET'&&u.pathname==='/PTC_DDD/Usuarios/BuscarUsuariosPorNomeCpf'&&!u.search))return tela(`<label for="nome">Candidato/Colaborador:</label><input id="nome" type="text"/>
  <button onclick="if(document.getElementById('nome').value==='00000000000')document.querySelector('table').hidden=false">Pesquisar</button>
  <table hidden><tr><td><button onclick="location.href='/erro'">Lupa 1</button></td><td>111.111.111-11</td><td>EXEMPLO LOCAL</td></tr>
  <tr><td><button onclick="location.href='/g360_ddd/?id=ficticio'">Lupa 2</button></td><td>000.000.000-00</td><td>EXEMPLO LOCAL</td></tr></table>`);
  if(u.pathname==='/g360_ddd/')return tela(`<h1>EXEMPLO LOCAL</h1><p>CPF 000.000.000-00</p><button onclick="document.querySelector('aside').innerText='Telefone (11) 90000-0000'">Consultar Contato</button><aside>********</aside>`);
  return req.respond({status:404,body:''});
 });
 await p.goto('https://portal.gpssa.com.br/GPS/Home');
 const telefones=await abrirContato(p,{dados:{nome:'EXEMPLO LOCAL'}},'00000000000');
 assert.deepEqual([...new Set(telefones)],['(11) 90000-0000']);

}finally{await browser.close();}

});
