import puppeteer from 'puppeteer';
import assert from 'node:assert/strict';
import {abrirContato} from '../src/modules/rh/g360.js';
import test from 'node:test';
test('RH • acesso G360 simulado, homônimos, lupa e leitura de telefone',{skip:!process.env.TEST_RH_CHROMIUM},async()=>{
const browser=await puppeteer.launch({headless:true,executablePath:process.env.TEST_RH_CHROMIUM,args:['--disable-background-networking']});
try{
 const p=await browser.newPage();
 await p.setRequestInterception(true);
 p.on('request',async req=>{
  const u=new URL(req.url());
  const tela=body=>req.respond({status:200,contentType:'text/html; charset=utf-8',body});
  if(u.pathname==='/GPS/Home')return tela(`<span class="x-tree-node-text" onclick="document.querySelector('iframe').src='/Busca'">4.1 Buscar Usuário por Nome ou CPF</span><iframe></iframe>`);
  if(u.pathname==='/Busca')return tela(`<label for="nome">Candidato/Colaborador:</label><input id="nome" type="text"/>
  <button onclick="if(document.getElementById('nome').value==='EXEMPLO LOCAL')document.querySelector('table').hidden=false">Pesquisar</button>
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
