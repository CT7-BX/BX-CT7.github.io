/* SPDX-License-Identifier: GPL-3.0-or-later */
'use strict';
const $=id=>document.getElementById(id);
const phaseLabels={receiving:'Recebendo arquivos',validating:'Conferindo arquivos',preparing:'Preparando o modelo',creating:'Criando o novo save',copying:'Gravando arquivos',verifying:'Conferindo a cópia gravada',finalizing:'Finalizando e desmontando',complete:'Concluído',error:'Falha',interrupted:'Interrompido',checking:'Conferindo o resultado'};
let client=null,busy=false,queueRunning=false,stopQueue=false,runComplete=false,models=[],backups=[],lastJob='',mobileURL='',lastContext=null;
let report={tool:'BX World Bridge',version:'0.3.2',consoleTest:'pending',results:[]};
try{lastJob=sessionStorage.getItem('bx-last-job')||'';}catch{}
try{lastContext=JSON.parse(sessionStorage.getItem('bx-last-context')||'null');}catch{}
function status(text,error=false){$('status').textContent=text;$('status').className=error?'error':'';}
function controls(value=busy){
  busy=value;for(const id of ['key','connect','model','world','backups'])$(id).disabled=busy;
  $('refresh').disabled=busy||!client;$('install').disabled=busy||!client||!models.length||!$('world').files.length||runComplete;
  $('backup').disabled=busy||!client||!models.length;
  $('restore').disabled=busy||!client||!models.length||!backups.length;
  $('export').disabled=busy||!client||!backups.length;
  $('stop').disabled=!queueRunning||stopQueue;$('resume').hidden=!lastJob;$('resume').disabled=busy||!client;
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
  const [worlds,stored,history]=await Promise.all([client.request('worlds'),client.request('backups'),client.request('history')]);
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
  const packet=await client.prepare(input,model,fromBackup);
  const fingerprint=Bridge.crc32(new Uint8Array(input)).toString(16)+':'+input.byteLength+':'+model;
  const recovery=lastContext?.fingerprint===fingerprint&&['pending','uncertain'].includes(lastContext.status);
  const job=recovery?lastContext.id:client.id();remember(job);
  lastContext={id:job,fingerprint,status:'pending'};
  const saveContext=()=>{try{sessionStorage.setItem('bx-last-context',JSON.stringify(lastContext));}catch{}};
  saveContext();
  report.results.push({file:name,jobId:job,worldName:packet.result.name,worldVersion:packet.result.worldVersion,templateVersion:packet.result.ps4Version,warnings:packet.result.warnings,status:'pending'});
  try{
    const result=await client.install(model,job,packet.body,{recoverOnly:recovery});
    lastContext.status='complete';saveContext();
    Object.assign(report.results[report.results.length-1],{status:result.status,saveId:result.saveId});
    return {result,warnings:packet.result.warnings};
  }catch(e){lastContext.status=e.uncertain||e.unknown?'uncertain':'error';saveContext();report.results[report.results.length-1].status=lastContext.status;throw e;}
}
$('connect').addEventListener('click',async()=>{
  if(busy)return;controls(true);client=null;$('connected').hidden=true;
  try{
    client=new BXClient($('key').value.trim().toLowerCase(),{onProgress:progress});
    const info=await client.request('info');
    if(info.version!=='0.3.2')throw new Error('Instale o PKG BX World Bridge 0.3.2 no PS4 para usar esta página.');
    report.console=info;
    $('metrics').replaceChildren(...['BX '+info.version,'Firmware '+info.firmware,info.titleId].map(text=>{const e=document.createElement('span');e.textContent=text;return e;}));
    $('diagnosis').textContent='Conexão HTTP local confirmada. Firmware '+info.firmware+'. Verificação de carregamento no Minecraft pendente.';
    await lists();$('connected').hidden=false;
    status(models.length?'PS4 conectado. Escolha os mapas ou um backup.':'Nenhum mundo CUSA00265 encontrado. Crie um no Minecraft e atualize a lista.');
  }catch(e){client=null;recordError(e);}finally{controls(false);}
});
$('refresh').addEventListener('click',async()=>{if(busy||!client)return;controls(true);try{await lists();status('Listas atualizadas.');}catch(e){recordError(e);}finally{controls(false);}});
$('world').addEventListener('change',()=>{runComplete=false;$('queue').replaceChildren();controls();});
$('stop').addEventListener('click',()=>{if(!queueRunning)return;stopQueue=true;controls();status('A fila vai parar após a conclusão do mapa atual.');});
$('install').addEventListener('click',async()=>{
  if(busy||!client||runComplete||!models.length)return;
  const files=Array.from($('world').files);if(!files.length)return;
  stopQueue=false;runComplete=false;queueRunning=true;controls(true);$('queue').replaceChildren();let done=0;
  try{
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
  try{const result=await client.resume(lastJob);status('Gravação confirmada pelo console: '+result.saveId+'\nAbra o Minecraft para testar o mundo.');await lists();}catch(e){recordError(e);}finally{controls(false);}
});
$('backup').addEventListener('click',async()=>{
  if(busy||!client||!models.length)return;controls(true);$('download-backup').hidden=true;
  try{
    status('Criando uma cópia completa no PS4…');
    const result=await client.request('backup/'+encodeURIComponent($('model').value)+'/'+client.id(),{method:'POST',body:new Uint8Array(0),timeout:1200000});
    $('download-backup').href=client.route('backupfile/'+result.backupId);$('download-backup').download='BX-backup-'+result.backupId+'.zip';$('download-backup').hidden=false;
    await lists();$('backups').value=result.backupId;status('Backup guardado no PS4. Toque em “Baixar backup ZIP” para guardar outra cópia no celular.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('restore').addEventListener('click',async()=>{
  if(busy||!client||!models.length||!$('backups').value)return;controls(true);
  try{
    status('Lendo o backup do console…');const bytes=await client.request('backupfile/'+$('backups').value);
    if(!(bytes instanceof Uint8Array))throw new Error('O console não retornou o backup.');
    const {result}=await importOne(bytes,'backup-'+$('backups').value,true);
    await lists();status('Backup restaurado em um novo mundo: '+result.saveId+'\nAbra o Minecraft para testar.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('export').addEventListener('click',async()=>{
  if(busy||!client||!$('backups').value)return;controls(true);
  try{
    status('Preparando o mapa para o celular…');const bytes=await client.request('backupfile/'+$('backups').value);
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
window.addEventListener('pagehide',()=>{if(mobileURL)URL.revokeObjectURL(mobileURL);});
controls(false);
