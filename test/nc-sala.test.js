import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,rmdir} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {iniciarSala,encerrarSala,consultarSala,emPareamento,invalidarSala,urlSala} from '../src/modules/regulatorio/sala-outlook.js';
import {enviarEmailOutlook} from '../src/modules/regulatorio/outlook-web.js';

test('sala temporária pertence a uma sessão, bloqueia envio e aguarda liberação do volume',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'mrh-sala-'));
  const arquivo=nome=>path.join(dir,nome);
  Object.assign(process.env,{NC_OUTLOOK_WEB:'true',NC_OUTLOOK_ACCOUNT:'teste@example.test',
    NC_OUTLOOK_PROFILE:dir,NC_OUTLOOK_ROOM_URL:'http://inseguro.test'});
  assert.equal(urlSala(),undefined);
  await assert.rejects(iniciarSala('admin'));
  process.env.NC_OUTLOOK_ROOM_URL='https://privado.example.test';
  t.after(async()=>{
    await rm(arquivo('.nc-ativa'),{force:true});
    await rm(arquivo('.nc-pronta'),{force:true});
    await encerrarSala('admin');
    await rmdir(dir);
  });
  const inicio=await iniciarSala('admin');
  assert.equal(inicio.estado,'pareando');
  assert.equal(inicio.chave,undefined);
  assert.ok(inicio.expira-Date.now()<=600000);
  const [id,,chave]=(await readFile(arquivo('.nc-sala'),'utf8')).trim().split(' ');
  assert.match(chave,/^[a-f0-9]{48}$/);
  await writeFile(arquivo('.nc-ativa'),id);
  assert.equal((await consultarSala('admin')).url,undefined);
  await writeFile(arquivo('.nc-pronta'),'');
  assert.equal((await consultarSala('admin')).chave,chave);
  assert.equal((await iniciarSala('outro')).chave,undefined);
  assert.equal(await encerrarSala('outro'),false);
  assert.match(await enviarEmailOutlook('teste@example.test','teste','teste'),/pareamento/);
  const fim=encerrarSala('admin');
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(await emPareamento(),true);
  await rm(arquivo('.nc-ativa'));
  assert.equal(await fim,true);
  assert.equal(await emPareamento(),false);
  await writeFile(arquivo('.nc-sala'),'antiga');
  await invalidarSala();
  assert.equal(await emPareamento(),false);
});
