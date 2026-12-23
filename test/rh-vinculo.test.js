import test from 'node:test';
import assert from 'node:assert/strict';
import {localizarDocumento,consultar} from '../src/modules/rh/servidor.js';

const pessoa={mrh:'9001',dia:'2026-01-01',dados:{matricula:'000123',filial:'02'}};
const linha={DS_ID:'9001 ',RA_NOME:'EXEMPLO LOCAL',RA_FILIAL:' ',DS_FILIAL:'02',RA_MAT:'000123',
  DS_CR:'123',DS_ULTIMO_DIA_TRABALHO_EFETIVO:'20260101',DS_ID_PROCESSO_RESCISAO:'1',
  RA_CPF:'***',DS_CPF:'012.345.678-90'};
const frame={evaluate:async(fn,args)=>fn(args)};
function portal(t,resposta){
  globalThis.location={origin:'https://portal.gpssa.com.br'};
  t.after(()=>{delete globalThis.location;});
  t.mock.method(globalThis,'fetch',async url=>Response.json(resposta(url.searchParams)));
}

test('RH • busca em duas janelas, paginação sem total e CPF alternativo só no contato',async t=>{
  const consultas=[];
  portal(t,q=>{
    const de=q.get('DataDe'),ate=q.get('DataAte'),pagina=q.get('page');
    consultas.push([de,ate,pagina]);
    if(de==='20251201')return {total:0,data:[]};
    return {total:0,data:pagina==='1'?[{...linha,DS_ID:9002}]:[linha]};
  });
  assert.equal(await localizarDocumento(frame,undefined,pessoa),'01234567890');
  assert.deepEqual(consultas,[['20251201','20260201','1'],['20251003','20260401','1'],['20251003','20260401','2']]);
});

test('RH • sincronização não extrai documentos e contato recusa divergências',async t=>{
  let data=[linha];
  portal(t,()=>({total:data.length,data}));
  const [registro]=await consultar(frame,{de:'20251201',ate:'20260201'});
  assert.equal(Object.keys(registro).some(k=>/cpf|documento/i.test(k)),false);
  for(const [alteracao,motivo] of [[{RA_MAT:'123'},/matrícula/],[{RA_FILIAL:'03'},/filial/],
    [{RA_CPF:'11111111111'},/CPFs divergentes/],[{DS_CPF:null},/CPF completo/],
    [{D_E_L_E_T_:'*'},/bloqueada/],[{DS_ID:9002},/não encontrada/]]){
    data=[{...linha,...alteracao}];
    await assert.rejects(localizarDocumento(frame,undefined,pessoa),motivo);
  }
});
