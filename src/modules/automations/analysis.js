import yauzl from 'yauzl';
// Static heuristics only. Never import, execute, install or send uploaded code to another service.
const excluded=/(^|\/)(node_modules|\.git|\.venv|venv|\.projetos-venv|\.projetos-linux-venv|\.projetos-browser-profiles|\.projetos-home|__pycache__|[^/]*chrome_profile)(\/|$)/i;
const supported=/\.(py|[cm]?js|ts|json|ps1|sh|bat|cmd)$|(^|\/)(requirements[^/]*\.txt|\.env(?:\.[^/]*)?)$/i;
export async function analyzeZip(filename,info,{platform,runtime}){
 const sources=[],names=[];let skipped=0,total=0;
 await new Promise((resolve,reject)=>yauzl.open(filename,{lazyEntries:true,validateEntrySizes:true,strictFileNames:true},(error,zip)=>{
  if(error)return reject(new Error('Não foi possível analisar o ZIP.'));
  const fail=()=>{zip.close();reject(new Error('Não foi possível ler o código do pacote.'));};zip.on('error',fail);zip.on('end',resolve);
  zip.on('entry',entry=>{
   const name=entry.fileName.slice(info.package_root.length);names.push(name);
   if(entry.fileName.endsWith('/')||excluded.test(name)){zip.readEntry();return;}
   if(!supported.test(name)){if(/\.(exe|dll|so|pyd|pyc|jar|wasm)$/i.test(name))skipped++;zip.readEntry();return;}
   if(entry.uncompressedSize>512*1024||total+entry.uncompressedSize>8*1024*1024||sources.length>=200){skipped++;zip.readEntry();return;}
   zip.openReadStream(entry,(err,stream)=>{
    if(err)return fail();const parts=[];let size=0;stream.on('error',fail);
    stream.on('data',chunk=>{size+=chunk.length;if(size>512*1024){stream.destroy();fail();return;}parts.push(chunk);});
    stream.on('end',()=>{total+=size;sources.push({file:name,text:Buffer.concat(parts).toString('utf8')});zip.readEntry();});
   });
  });zip.readEntry();
 }));
 const findings=[],seen=new Set();let omitted=0;
 const add=(code,severity,file,line,message,advice)=>{const key=code+file;if(seen.has(key))return;seen.add(key);if(findings.length>=150){omitted++;return;}findings.push({code,severity,file,line,message,advice});};
 const rules=[
  ['desktop',/selenium|pyautogui|ImageGrab|webdriver|playwright/i,'warning','Automação de navegador ou desktop detectada.','Confira sessão, navegador, perfil, autenticação e disponibilidade de interface gráfica.'],
  ['shell',/shell\s*=\s*True|os\.system\s*\(|child_process|subprocess\.(?:run|Popen|call)/,'warning','O código inicia comandos ou processos externos.','Revise comandos, argumentos e entrada de usuários antes de liberar execução.'],
  ['dynamic',/\b(?:eval|exec)\s*\(|pickle\.loads?\s*\(/,'high','Execução dinâmica ou desserialização potencialmente perigosa.','Revise a origem dos dados; não execute entradas não confiáveis.'],
  ['delete',/shutil\.rmtree|os\.(?:remove|unlink)\s*\(|fs\.(?:rm|unlink)|Remove-Item/i,'high','Operação que pode excluir arquivos.','Confira os destinos e preserve um backup antes da execução.'],
  ['tls',/verify\s*=\s*False|rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=/,'high','Possível desativação da validação TLS.','Mantenha validação de certificado ativa.'],
  ['loop',/while\s+True\s*:|while\s*\(\s*true\s*\)/,'warning','Laço contínuo detectado.','Confira pausas, consumo de recursos e tempo limite do job.'],
  ['credentials',/(?:password|senha|secret|api[_-]?key|token)\s*["']?\s*[:=]\s*["'][^"'\r\n]{4,}["']/i,'high','Possível credencial gravada no arquivo (valor oculto).','Revise e restrinja o pacote; prefira configuração protegida. Não compartilhe perfis ou segredos.'],
  ['http-timeout',/requests\.(?:get|post|put|delete|patch)\s*\(/,'warning','Chamada HTTP detectada; o analisador não comprova timeout e tratamento de falhas.','Confira timeout, tentativas e prevenção de ações duplicadas.'],
  ['external-effects',/sendmail|send_message|enviar_mensage|rascunh|smtp|whatsapp/i,'warning','Integração que pode produzir ações em serviços externos.','Confira destinatários e regras; teste sem contatos reais antes de habilitar repetição.'],
 ];
 for(const source of sources){
  if(source.file.endsWith('.json')){try{JSON.parse(source.text);}catch{add('json','blocker',source.file,null,'JSON inválido.','Corrija o arquivo antes de cadastrar o pacote.');}}
  source.text.split('\n').forEach((line,i)=>{for(const [code,pattern,severity,message,advice] of rules)if(pattern.test(line))add(code,severity,source.file,i+1,message,advice);});
  const hasWindows=/powershell|win32\w*|\b(?:winreg|msvcrt)\b|[A-Z]:\\(?:Program Files|Users)|os\.startfile|ctypes\.windll/i.test(source.text);
  if(hasWindows&&platform==='windows')add('windows','warning',source.file,null,'Referências específicas de Windows.','Este pacote exige validação no sistema escolhido.');
  if(hasWindows&&platform==='linux'){
   if(/\.(bat|cmd|ps1)$/i.test(source.file))add('windows-helper','warning',source.file,null,'Script auxiliar Windows incluído no pacote.','O executor Linux inicia somente o arquivo Python/Node selecionado; agendadores Windows não são executados.');
   else if(source.file.endsWith('.py')&&runtime==='python'){
    if(/[A-Z]:\\[^\r\n"']*\\(?:chrome|chromedriver)\.exe/i.test(source.text))add('linux-browser-compat','warning',source.file,null,'Caminho Windows de Chrome/ChromeDriver detectado.','O ambiente Linux Browser substitui esse caminho durante a execução, sem editar o código do ZIP.');
    if(/\bpowershell(?:\.exe)?\b/i.test(source.text)){
     const clipboard=/System\.Drawing\.Image.*FromFile/.test(source.text)&&/System\.Windows\.Forms\.Clipboard.*SetImage/.test(source.text);
     add('linux-clipboard-compat',clipboard?'warning':'blocker',source.file,null,clipboard?'Operação de imagem na área de transferência identificada.':'Comando PowerShell sem compatibilidade identificada.',clipboard?'O ambiente traduz somente o padrão de cópia de imagem suportado. Outros comandos PowerShell são recusados.':'PowerShell geral não é emulado. Remova a dependência ou use uma implementação compatível.');
    }
    source.text.split('\n').forEach((line,i)=>{
     if(/\b(?:import|from)\s+(?:win32\w*|winreg|msvcrt)|ctypes\.(?:windll|WinDLL)|os\.startfile/.test(line)||(/[A-Z]:\\(?:Program Files|Users)/.test(line)&&!/[\\/](?:chrome|chromedriver)\.exe/i.test(line)))add('windows-native','blocker',source.file,i+1,'Dependência Windows não coberta pelo ambiente Linux.','A camada de compatibilidade cobre Selenium Chrome e cópia de imagem; não fornece APIs nativas Windows.');
    });
   }else add('windows-native','blocker',source.file,null,'Dependência Windows fora da compatibilidade Python/Selenium.','O runtime Linux não executa componentes nativos Windows.');
  }
  if(/(^|\/)package\.json$/.test(source.file)){try{const p=JSON.parse(source.text);if(p.scripts?.postinstall||p.scripts?.install||p.scripts?.preinstall)add('install-script','warning',source.file,null,'Scripts de instalação presentes.','O executor Node usa --ignore-scripts; dependências que exigem esses scripts podem falhar.');}catch{}}
 }
 if(platform==='linux'&&runtime==='python'){
  for(const {file,text} of sources){
   if(file==='requirements.txt'&&/^\s*pywin32(?:\s*(?:[<>=!~][^;#\r\n]*)?)?\s*(?:#.*)?$/im.test(text))
    add('windows-package','blocker',file,null,'A instalação de pywin32 falha no Linux.','Retire pywin32 das dependências Linux e adapte as chamadas de Outlook COM e área de transferência no código.');
   if(file.endsWith('.py')&&/ChromeDriverManager\s*\(/.test(text))
    add('linux-driver','warning',file,null,'O script tenta baixar um ChromeDriver.','O executor Linux já fornece Chromium e /usr/bin/chromedriver. Use webdriver.Chrome() com o driver instalado.');
   if(file.endsWith('.py')&&/^\s*input\s*\(/m.test(text))
    add('terminal-input','warning',file,null,'Uma etapa espera confirmação no terminal.','O terminal do robô Linux não aceita entrada. Adapte o script para aguardar a confirmação na página e faça o login em Acompanhar → Abrir tela do robô.');
  }
 }
 if(names.some(n=>/chrome_profile|Cookies$|Login Data$/i.test(n)))add('profiles','high','Pacote',null,'Perfis ou sessões de navegador incluídos.','Podem conter sessões autenticadas e depender do usuário Windows original. Remova o perfil da cópia para Linux. Faça o primeiro login em Acompanhar → Abrir tela do robô e reutilize o perfil no workspace deste cadastro.');
 if(skipped||omitted)add('coverage','warning','Pacote',null,`Análise parcial: ${skipped} arquivo(s) não inspecionado(s); ${omitted} achado(s) adicionais omitidos.`,'Arquivos binários, dependências, perfis e arquivos grandes exigem revisão separada.');
 if(!sources.some(s=>s.file===info.entrypoint))add('entry-unread','blocker',info.entrypoint,null,'O arquivo inicial não pôde ser analisado dentro dos limites.','Use código-fonte de até 512 KiB no arquivo inicial e remova conteúdo excedente.');
 if(runtime==='python'){
  const req=sources.find(s=>s.file==='requirements.txt');
  if(!req)add('requirements','warning','requirements.txt',null,'Não há requirements.txt na raiz do pacote.','Declare bibliotecas externas necessárias. A biblioteca padrão não exige instalação.');
  const libraries={requests:'requests',selenium:'selenium',openpyxl:'openpyxl',pandas:'pandas',PIL:'Pillow',psutil:'psutil',schedule:'schedule',webdriver_manager:'webdriver-manager',playwright:'playwright',pyautogui:'PyAutoGUI',win32com:'pywin32'};
  for(const [module,dependency] of Object.entries(libraries)){
   const found=sources.find(s=>s.file.endsWith('.py')&&new RegExp('(?:from|import)\\s+'+module+'(?:[.\\s,]|$)','m').test(s.text));
   if(found&&!new RegExp('^\\s*'+dependency+'(?:[<>=!~;\\[\\s]|$)','im').test(req?.text||''))add('dependency-'+module,'warning',found.file,null,`Biblioteca ${dependency} usada e não declarada diretamente em requirements.txt.`,module==='openpyxl'?'O ambiente Browser provisiona openpyxl como suporte; inclua a dependência para portabilidade.':'Confira dependências transitivas ou declare a biblioteca explicitamente.');
  }
 }
 findings.sort((a,b)=>['blocker','high','warning'].indexOf(a.severity)-['blocker','high','warning'].indexOf(b.severity));
 return {version:2,environment:platform==='linux'?'linux-browser-v1':'windows-native',analyzed_at:new Date().toISOString(),status:findings.some(f=>f.severity==='blocker')?'blocked':findings.length?'review':'checked',files_scanned:sources.length,files_total:info.file_count,findings,platform,runtime,entrypoint:info.entrypoint,sha256:info.package_sha256,limits:'Análise estática por regras; não executa o código, não é antivírus, não verifica todas as vulnerabilidades das dependências e não garante ausência de falhas.'};
}
