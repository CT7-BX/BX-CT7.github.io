/* SPDX-License-Identifier: GPL-3.0-or-later */
'use strict';
const $=id=>document.getElementById(id);
const phaseLabels={receiving:'Recebendo arquivos',validating:'Conferindo arquivos',preparing:'Preparando o modelo',creating:'Criando o novo save',copying:'Gravando arquivos',verifying:'Conferindo a cópia gravada',finalizing:'Finalizando e desmontando',complete:'Concluído',error:'Falha',interrupted:'Interrompido',checking:'Conferindo o resultado'};
let client=null,busy=false,queueRunning=false,stopQueue=false,runComplete=false,models=[],backups=[],lastJob='',mobileURL='',renamedURL='',lastContext=null;
let report={tool:'BX World Bridge',version:'0.8.1',consoleTest:'pending',results:[]};
try{lastJob=sessionStorage.getItem('bx-last-job')||'';}catch{}
try{lastContext=JSON.parse(sessionStorage.getItem('bx-last-context')||'null');}catch{}
let savedPair=null;
try{const p=JSON.parse(localStorage.getItem('bx-pair-v1')||'null');if(p&&/^[a-f0-9]{32}$/.test(p.credential))savedPair=p;}catch{}
function savePair(value){
  savedPair=value;
  try{if(value)localStorage.setItem('bx-pair-v1',JSON.stringify(value));else localStorage.removeItem('bx-pair-v1');return true;}catch{return false;}
}
$('pair-name').value=savedPair?.name||'Meu PS4';
const editInputs={
  Difficulty:'world-difficulty',GameType:'world-mode',
  SpawnX:'spawn-x',SpawnY:'spawn-y',SpawnZ:'spawn-z',
  dodaylightcycle:'daylight-cycle',keepinventory:'keep-inventory'
};
const copyInputs=['new-world-name',...Object.values(editInputs),'disable-packs','activate-packs','repair-level','apply-addon'];
const hasPendingUpload=()=>['pending','uncertain'].includes(lastContext?.status);
function selectedEdits(){
  return Object.fromEntries(Object.entries(editInputs).filter(([,id])=>$(id).value!=='').map(([key,id])=>[key,Number($(id).value)]));
}
function pairControls(){
  $('saved-console').textContent=savedPair?'Console salvo: '+savedPair.name:'Nenhum console salvo neste navegador.';
  $('forget-pair').hidden=!savedPair;
  $('save-pair').disabled=busy||!client||!report.console?.pairingSession||!!savedPair;
  $('revoke-pairs').disabled=busy||!client||!report.console?.pairingSession;
  $('test-model').disabled=busy||!client||!models.length;
  $('test-map').disabled=busy||!$('world').files.length;
  $('test-addon').disabled=busy||!$('addon-file').files.length;
  $('rename-world').disabled=busy||$('world').files.length!==1;
  $('test-fs').disabled=busy||!client;
  $('forget-pair').disabled=busy;
  $('rename-pair').disabled=busy||!savedPair;
}
function status(text,error=false){$('status').textContent=text;$('status').className=error?'error':'';}
function controls(value=busy){
  busy=value;for(const id of ['key','connect','model','world','backups','performance-profile','isolate-sky','addon-file','backup-first',...copyInputs])$(id).disabled=busy;
  $('refresh').disabled=busy||!client;$('install').disabled=busy||!client||!models.length||!$('world').files.length||runComplete;
  $('backup').disabled=busy||!client||!models.length;
  $('duplicate').disabled=$('backup').disabled;
  $('discard-upload').hidden=!client?.chunkBytes||!hasPendingUpload();
  $('discard-upload').disabled=busy;
  $('restore').disabled=busy||!client||!models.length||!backups.length;
  $('export').disabled=busy||!client||!backups.length;
  $('stop').disabled=!queueRunning||stopQueue;$('resume').hidden=!lastJob;$('resume').disabled=busy||!client;
  pairControls();
}
function progress(record){
  if(Number.isFinite(record.progress)){$('progress').hidden=false;$('progress').value=record.progress;}
  status(record.message||phaseLabels[record.status]||'Processando…');
}
function remember(id){lastJob=id;try{sessionStorage.setItem('bx-last-job',id);}catch{}controls();}
function options(id,items,label){
  const current=$(id).value;
  $(id).replaceChildren(...items.map(item=>{const option=document.createElement('option');option.value=String(item.id);option.textContent=label(item);return option;}));
  if(items.some(item=>String(item.id)===current))$(id).value=current;
}
async function lists(){
  const worlds=await client.request('worlds');
  const stored=await client.request('backups');
  const history=await client.request('history');
  models=worlds.worlds;backups=stored.backups.sort((a,b)=>b.created-a.created);
  options('model',models,w=>w.name+' · '+w.saveId);
  options('backups',backups,b=>new Date(b.created*1000).toLocaleString()+' · '+(b.bytes/1048576).toFixed(1)+' MiB · '+b.id.slice(0,8));
  $('history').replaceChildren(...history.jobs.map(job=>{
    const row=document.createElement('tr');
    for(const value of [new Date(job.started*1000).toLocaleString(),phaseLabels[job.status]||job.status,job.error||job.saveId||'Em andamento']){const td=document.createElement('td');td.textContent=value;row.appendChild(td);}return row;
  }));
  report.history=history.jobs;report.backups=backups;controls();
}
function fileLink(id,bytes,name,type){
  if(id==='download-mobile'&&mobileURL)URL.revokeObjectURL(mobileURL);
  const url=URL.createObjectURL(new Blob([bytes],{type}));$(id).href=url;$(id).download=name;$(id).hidden=false;
  if(id==='download-mobile')mobileURL=url;return url;
}
function recordError(error){
  report.lastError={message:error.message,jobId:error.jobId||lastJob,record:error.record||null};
  status(error.message+(error.record?.saveId?'\nIdentificação do novo save: '+error.record.saveId:''),true);
}
async function importOne(input,name,fromBackup=false){
  const model=$('model').value;
  const isolateLegacySky=!!$('isolate-sky')?.checked&&!fromBackup;
  const profile=fromBackup?'original':($('performance-profile').value||'original');
  const packet=await client.prepare(input,model,fromBackup,isolateLegacySky,profile);
  const fingerprint=(fromBackup?'backup:':'map:')+Bridge.crc32(input instanceof Uint8Array?input:new Uint8Array(input)).toString(16)+':'+input.byteLength+':'+model+':'+(isolateLegacySky?'sky-safe':'original')+':'+profile;
  const recovery=lastContext?.fingerprint===fingerprint&&['pending','uncertain'].includes(lastContext.status);
  if(client.chunkBytes&&!recovery&&hasPendingUpload()){
    throw new Error('Retome o mesmo mapa ou descarte o envio parcial antes de iniciar outro.');
  }
  const job=recovery?lastContext.id:client.id();remember(job);
  lastContext={id:job,fingerprint,status:'pending'};
  const saveContext=()=>{try{sessionStorage.setItem('bx-last-context',JSON.stringify(lastContext));}catch{}};
  saveContext();
  report.results.push({file:name,jobId:job,worldName:packet.result.name,worldVersion:packet.result.worldVersion,templateVersion:packet.result.ps4Version,warnings:packet.result.warnings,addons:packet.result.addons,performance:packet.result.performance,status:'pending'});
  try{
    const result=await client.install(model,job,packet.body,{recoverOnly:recovery});
    lastContext.status='complete';saveContext();
    Object.assign(report.results[report.results.length-1],{status:result.status,saveId:result.saveId});
    return {result,warnings:packet.result.warnings};
  }catch(e){lastContext.status=e.uncertain||e.unknown?'uncertain':'error';saveContext();report.results[report.results.length-1].status=lastContext.status;throw e;}
}
async function connectConsole(token,automatic=false){
  if(busy)return;controls(true);client=null;$('connected').hidden=true;
  try{
    client=new BXClient(token,{onProgress:progress});
    const info=await client.request('info');
    if(info.version!=='0.8.1')throw new Error('Instale o PKG BX World Bridge 0.8.1 no PS4 para usar esta página.');
    client.chunkBytes=info.chunkBytes===1048576?info.chunkBytes:0;
    report.console=info;
    $('metrics').replaceChildren(...['BX '+info.version,'Firmware '+info.firmware,info.titleId].map(text=>{const e=document.createElement('span');e.textContent=text;return e;}));
    $('diagnosis').textContent='Conexão HTTP local confirmada. Firmware '+info.firmware+'. Verificação de carregamento no Minecraft pendente.';
    await lists();$('connected').hidden=false;
    status(models.length?'PS4 conectado. Escolha os mapas ou um backup.':'Nenhum mundo CUSA00265 encontrado. Crie um no Minecraft e atualize a lista.');
  }catch(e){client=null;if(automatic){status('Não foi possível reconectar ao console salvo. Digite o código atual do PS4 para entrar novamente.',true);}else recordError(e);}finally{controls(false);}
}
$('connect').addEventListener('click',()=>connectConsole($('key').value.trim().toLowerCase()));
$('save-pair').addEventListener('click',async()=>{
  if(busy||!client||!report.console?.pairingSession||savedPair)return;
  controls(true);
  try{
    const data=await client.request('pair',{method:'POST',body:new Uint8Array(0)});
    if(!/^[a-f0-9]{32}$/.test(data.credential||''))throw new Error('Credencial de pareamento inválida.');
    const next=new BXClient(data.credential,{onProgress:progress});
    const name=$('pair-name').value.trim().slice(0,50)||'Meu PS4';
    if(!savePair({credential:data.credential,name})){
      try{await next.request('forget',{method:'POST',body:new Uint8Array(0)});}catch{}
      savedPair=null;throw new Error('O navegador não permitiu salvar o pareamento.');
    }
    next.chunkBytes=info.chunkBytes===1048576?info.chunkBytes:0;
    client=next;report.console.pairingSession=false;$('key').value='';
    status('PS4 salvo. A reconexão será automática ao abrir este endereço.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('rename-pair').addEventListener('click',()=>{
  if(busy||!savedPair)return;
  const name=$('pair-name').value.trim().slice(0,50)||'Meu PS4';
  if(!savePair({...savedPair,name})){status('Não foi possível salvar o nome neste navegador.',true);return;}
  pairControls();status('Nome do console atualizado.');
});
$('forget-pair').addEventListener('click',async()=>{
  if(busy||!savedPair)return;controls(true);
  try{
    const remembered=new BXClient(savedPair.credential);
    await remembered.request('forget',{method:'POST',body:new Uint8Array(0)});
    savePair(null);client=null;$('connected').hidden=true;status('Pareamento revogado. Digite o código atual para conectar.');
  }catch(e){savePair(null);client=null;$('connected').hidden=true;status('Credencial removida deste navegador. Para garantir a revogação no PS4, conecte com o código atual e revogue todos os dispositivos.',true);}
  finally{controls(false);}
});
$('revoke-pairs').addEventListener('click',async()=>{
  if(busy||!client||!report.console?.pairingSession)return;controls(true);
  try{await client.request('revoke-all',{method:'POST',body:new Uint8Array(0)});savePair(null);status('Todos os pareamentos persistentes foram revogados.');}
  catch(e){recordError(e);}finally{controls(false);}
});
$('addon-file').addEventListener('change',()=>{clearRenamedCopy();controls();});
$('test-addon').addEventListener('click',async()=>{
  const file=$('addon-file').files[0];
  if(busy||!file)return;
  controls(true);
  delete report.addonCheck;
  try{
    if(file.size>Bridge.limits.input)throw new Error('Arquivo acima de 256 MiB.');
    const info=await Bridge.inspectAddon(await file.arrayBuffer(),file.name);
    report.addonCheck={file:file.name,...info};
    const packs=info.packs.map(p=>p.name+' · '+p.version.join('.')+' · '+p.modules.join(', '));
    status([file.name,...packs,...info.issues].join('\n'),info.issues.length>0);
  }catch(error){recordError(error);}finally{controls(false);}
});
function packIds(id){return $(id).value.toLowerCase().split(',').map(value=>value.trim()).filter(Boolean);}
function clearRenamedCopy(){
  if(renamedURL)URL.revokeObjectURL(renamedURL);
  renamedURL='';
  $('download-renamed').hidden=true;
}
for(const id of copyInputs){
  $(id).addEventListener('input',()=>{clearRenamedCopy();controls();});
}
$('rename-world').addEventListener('click',async()=>{
  if(busy||$('world').files.length!==1)return;
  const file=$('world').files[0];
  controls(true);
  clearRenamedCopy();
  try{
    if(file.size>Bridge.limits.input)throw new Error('Arquivo acima de 256 MiB.');
    const options={edits:selectedEdits(),repair:!!$('repair-level').checked,
      disable:packIds('disable-packs'),activate:packIds('activate-packs')};
    const title=$('new-world-name').value;
    if(title.trim())options.name=title;
    if($('apply-addon').checked){
      const addon=$('addon-file').files[0];
      if(!addon||addon.size>Bridge.limits.input)throw new Error('Selecione um complemento de até 256 MiB.');
      options.addon={name:addon.name,bytes:await addon.arrayBuffer()};
    }
    const {output,changes,activePacks,recovered}=await Bridge.prepareWorldCopy(await file.arrayBuffer(),options,status);
    renamedURL=URL.createObjectURL(output);
    $('download-renamed').href=renamedURL;
    $('download-renamed').download='BX-copia.mcworld';
    $('download-renamed').hidden=false;
    const preview=Object.entries(changes).map(([field,change])=>field+' · '+change.before+' → '+change.after);
    if(activePacks)preview.push('Pacotes ativos: '+(activePacks.map(p=>p.id).join(', ')||'nenhum'));
    if(recovered)preview.push('Metadados recuperados de level.dat_old. Banco preservado.');
    status(['Cópia pronta para baixar.',...preview].join('\n'));
  }catch(error){recordError(error);}finally{controls(false);}
});
function mapDiagnostic(check){
  if(!check.ok)return check.file+' — '+check.error;
  const {performance:p,addons}=check;
  const mib=bytes=>(bytes/1048576).toFixed(1)+' MiB';
  const textures=p.packs.filter(pack=>pack.enabled&&pack.maxTexture)
    .map(pack=>pack.maxTexture).sort((a,b)=>b.rgbaBytes-a.rgbaBytes).slice(0,3)
    .map(texture=>texture.path+' · '+texture.width+' × '+texture.height+' · '+mib(texture.rgbaBytes)+' RGBA estimados');
  return [
    check.file+' — estrutura válida · '+check.worldVersion+' · '+check.checked+' arquivos',
    check.tables+' tabelas LevelDB · '+p.unverifiedFooters+' rodapés sem confirmação · '+p.databaseLogs+' logs · '+mib(p.databaseBytes)+' de banco · simulação '+(p.simulationDistance??'desconhecida')+' chunks',
    addons.packs.length+' pacotes · '+p.activeTextureCount+' PNG ativos · '+mib(p.activeRGBABytes)+' RGBA estimados',
    addons.candidates.length+' shaders de céu isoláveis · '+p.heavyCandidates.length+' pacotes pesados isoláveis',
    ...addons.packs.map(pack=>pack.name+' · '+pack.id+' · '+(pack.enabled?'ativo':'inativo')
      +' · '+pack.effects.particles+' partículas · '+pack.effects.animations+' animações · '+pack.effects.controllers+' controladores (arquivos)'),
    ...textures,...check.warnings,...p.notes
  ].join('\n');
}
$('test-map').addEventListener('click',async()=>{
  if(busy||!$('world').files.length)return;controls(true);
  const checks=[];report.mapChecks=checks;let bad=0;
  try{
    for(const file of Array.from($('world').files)){
      try{
        if(file.size>Bridge.limits.input)throw new Error('Arquivo acima de 256 MiB.');
        const info=await Bridge.inspectMap(await file.arrayBuffer(),message=>status(message));
        checks.push({file:file.name,ok:true,...info});
      }catch(e){bad++;checks.push({file:file.name,ok:false,error:e.message});}
    }
    status(checks.map(mapDiagnostic).join('\n\n')+'\nNenhum mapa foi enviado ao PS4.',bad>0);
  }finally{controls(false);}
});
$('test-fs').addEventListener('click',async()=>{
  if(busy||!client)return;controls(true);
  try{
    const info=await client.request('fscheck');
    report.fsCheck=info;
    status('Diagnóstico do armazenamento: '+(info.passed?'aprovado':'falhou')+' · '+info.stage+' · errno='+info.errno,!info.passed);
  }catch(e){recordError(e);}finally{controls(false);}
});
$('test-model').addEventListener('click',async()=>{
  if(busy||!client||!models.length)return;controls(true);
  try{const bytes=await client.request('template/'+encodeURIComponent($('model').value),{timeout:180000});
    const zip=Bridge.openZip(bytes),level=zip.entries.get('level.dat'),sfo=zip.entries.get('sce_sys/param.sfo');
    if(!level||!sfo||!zip.entries.get('sce_sys/keystone')?.size)throw new Error('Modelo incompleto: faltam metadados obrigatórios.');
    const meta=Bridge.levelMeta(await level.read());
    const layout=zip.entries.get('bx-model-layout.txt');
    const levelPath=layout?new TextDecoder().decode(await layout.read()):'level.dat';
    if(Bridge.parseSFO(await sfo.read()).get('TITLE_ID')?.text!=='CUSA00265')throw new Error('O modelo pertence a outro jogo.');
    report.modelCheck={ok:true,model:$('model').value,bytes:bytes.byteLength,levelPath,levelBytes:level.size,storageVersion:meta.storage,worldVersion:meta.meta.lastOpenedWithVersion};
    status('Modelo lido com sucesso. '+(bytes.byteLength/1048576).toFixed(2)+' MiB de metadados.\nArquivo: '+levelPath+' ('+level.size+' bytes)\nVersão do mundo: '+(meta.meta.lastOpenedWithVersion||[]).join('.')+(levelPath.endsWith('level.dat_old')?'\nUsando cópia anterior validada apenas como referência.':''));
  }catch(e){report.modelCheck={ok:false,model:$('model').value,error:e.message};recordError(e);}finally{controls(false);}
});
$('refresh').addEventListener('click',async()=>{if(busy||!client)return;controls(true);try{await lists();status('Listas atualizadas.');}catch(e){recordError(e);}finally{controls(false);}});
for(const id of ['world','performance-profile','isolate-sky'])$(id).addEventListener('change',()=>{if(id==='world')clearRenamedCopy();runComplete=false;$('queue').replaceChildren();controls();});
$('stop').addEventListener('click',()=>{if(!queueRunning)return;stopQueue=true;controls();status('A fila vai parar após a conclusão do mapa atual.');});
$('install').addEventListener('click',async()=>{
  if(busy||!client||runComplete||!models.length)return;
  const files=Array.from($('world').files);if(!files.length)return;
  stopQueue=false;runComplete=false;queueRunning=true;controls(true);$('queue').replaceChildren();let done=0;
  try{
    if($('backup-first').checked){
      status('Guardando backup do mundo de referência…');
      await backupSelected();
    }
    for(const file of files){
      if(stopQueue)break;
      const item=document.createElement('li');item.textContent=file.name+' — preparando';$('queue').appendChild(item);
      try{
        if(file.size>Bridge.limits.input)throw new Error('O mapa '+file.name+' excede '+Math.round(Bridge.limits.input/1048576)+' MiB.');
        const {result,warnings}=await importOne(await file.arrayBuffer(),file.name);
        done++;item.textContent=file.name+' — gravado: '+result.saveId+(warnings.length?' · '+warnings.join(' '):'');
      }catch(e){item.textContent=file.name+' — '+e.message;throw e;}
    }
    runComplete=true;await lists();
    status(done+' de '+files.length+' mapa(s) gravado(s).'+(stopQueue?' A fila foi parada.':'')+'\nFeche o BX no PS4 e abra o Minecraft para testar os novos mundos.');
  }catch(e){recordError(e);try{await lists();}catch{}}finally{queueRunning=false;controls(false);}
});
$('resume').addEventListener('click',async()=>{
  if(busy||!client||!lastJob)return;controls(true);
  try{
    const result=await client.resume(lastJob);
    if(lastContext?.id===lastJob){
      lastContext.status='complete';
      try{sessionStorage.setItem('bx-last-context',JSON.stringify(lastContext));}catch{}
    }
    status('Gravação confirmada pelo console: '+result.saveId+'\nAbra o Minecraft para testar o mundo.');
    await lists();
  }catch(e){
    if(e.record&&['error','interrupted'].includes(e.record.status)&&lastContext?.id===lastJob){
      lastContext.status='error';
      try{sessionStorage.setItem('bx-last-context',JSON.stringify(lastContext));}catch{}
    }
    recordError(e);
  }finally{controls(false);}
});
async function backupSelected(){
  const model=$('model').value;
  return await client.request('backup/'+encodeURIComponent(model)+'/'+client.id(),{method:'POST',body:new Uint8Array(0),timeout:1200000});
}
$('discard-upload').addEventListener('click',async()=>{
  if(busy||!client?.chunkBytes||!hasPendingUpload())return;
  controls(true);
  try{
    await client.request('discard/'+lastContext.id,{method:'POST',body:new Uint8Array(0)});
    lastContext=null;
    try{sessionStorage.removeItem('bx-last-context');}catch{}
    status('Envio parcial descartado.');
  }catch(error){recordError(error);}finally{controls(false);}
});
$('duplicate').addEventListener('click',async()=>{
  if(busy||!client||!models.length)return;
  controls(true);
  try{
    status('Guardando backup para duplicação…');
    const {backupId}=await backupSelected();
    const bytes=await client.readBackup(backupId);
    if(!(bytes instanceof Uint8Array))throw new Error('O console não retornou o backup.');
    const {result}=await importOne(bytes,'backup-'+backupId,true);
    await lists();
    status('Mundo duplicado. Novo save: '+result.saveId);
  }catch(error){recordError(error);}finally{controls(false);}
});
$('backup').addEventListener('click',async()=>{
  if(busy||!client||!models.length)return;controls(true);$('download-backup').hidden=true;
  try{
    status('Criando uma cópia completa no PS4…');
    const result=await backupSelected();
    $('download-backup').href=client.route('backupfile/'+result.backupId);$('download-backup').download='BX-backup-'+result.backupId+'.zip';$('download-backup').hidden=false;
    await lists();$('backups').value=result.backupId;status('Backup guardado no PS4. Toque em “Baixar backup ZIP” para guardar outra cópia no celular.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('restore').addEventListener('click',async()=>{
  if(busy||!client||!models.length||!$('backups').value)return;controls(true);
  try{
    status('Lendo o backup do console…');const bytes=await client.readBackup($('backups').value);
    if(!(bytes instanceof Uint8Array))throw new Error('O console não retornou o backup.');
    const {result}=await importOne(bytes,'backup-'+$('backups').value,true);
    await lists();status('Backup restaurado em um novo mundo: '+result.saveId+'\nAbra o Minecraft para testar.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('export').addEventListener('click',async()=>{
  if(busy||!client||!$('backups').value)return;controls(true);
  try{
    status('Preparando o mapa para o celular…');const bytes=await client.readBackup($('backups').value);
    if(!(bytes instanceof Uint8Array))throw new Error('O console não retornou o backup.');
    const mobile=await Bridge.exportWorld(bytes);
    fileLink('download-mobile',mobile,'BX-mapa-'+$('backups').value+'.mcworld','application/zip');
    status('Mapa preparado. Baixe o .mcworld e abra com o Minecraft do celular em uma versão compatível.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('report').addEventListener('click',()=>{
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  a.href=url;a.download='BX-World-Bridge-diagnostico.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
});
if(location.hash){$('key').value=location.hash.slice(1);history.replaceState(null,'',location.pathname);}
$('check-update').addEventListener('click',async()=>{
  const button=$('check-update'), result=$('update-result'), link=$('update-release');
  button.disabled=true;link.hidden=true;
  const abort=new AbortController();
  const timer=setTimeout(()=>abort.abort(),10000);
  try{
    const repo='https://api.github.com/repos/CT7-BX/BX-CT7.github.io';
    const response=await fetch(repo+'/releases?per_page=30',{credentials:'omit',referrerPolicy:'no-referrer',signal:abort.signal});
    if(!response.ok)throw new Error();
    const releases=await response.json();
    const prefix='bx-world-bridge-v';
    const parse=tag=>/^bx-world-bridge-v(\d+)\.(\d+)\.(\d+)-experimental$/.exec(tag)?.slice(1).map(Number);
    const compare=(a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2];
    const found=releases.filter(r=>!r.draft&&parse(r.tag_name)).map(r=>parse(r.tag_name)).sort((a,b)=>compare(b,a))[0];
    if(!found){result.textContent='Nenhuma pré-release encontrada.';return;}
    const version=found.join('.');
    result.textContent=(compare(found,report.version.split('.').map(Number))>0?'Versão mais nova disponível · ':'Última versão encontrada · ')+version;
    link.href='https://github.com/CT7-BX/BX-CT7.github.io/releases/tag/'+prefix+version+'-experimental';
    link.hidden=false;
  }catch{
    result.textContent='Não foi possível consultar o GitHub. Use o link de versões abaixo.';
  }finally{clearTimeout(timer);button.disabled=false;}
});
window.addEventListener('pagehide',()=>{if(mobileURL)URL.revokeObjectURL(mobileURL);clearRenamedCopy();});
controls(false);
const autoConnect=savedPair&&!$('key').value?connectConsole(savedPair.credential,true):Promise.resolve();
