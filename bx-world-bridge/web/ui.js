/* SPDX-License-Identifier: GPL-3.0-or-later */
'use strict';
const $=id=>document.getElementById(id);
const phaseLabels={receiving:'Recebendo arquivos',validating:'Conferindo arquivos',preparing:'Preparando o modelo',creating:'Criando o novo save',copying:'Gravando arquivos',verifying:'Conferindo a cópia gravada',finalizing:'Finalizando e desmontando',complete:'Concluído',error:'Falha',interrupted:'Interrompido',checking:'Conferindo o resultado'};
let client=null,busy=false,queueRunning=false,stopQueue=false,runComplete=false,models=[],backups=[],lastJob='',mobileURL='',lastContext=null;
let isolationFile=null,isolationItems=[],isolationURL='',downloadURLs=new Map(),pauseRequested=false,uploadActive=false;
let addonLibrary=[],levelScan=null,levelSource=null,savedTemplates=[],structureSource=null;
let consoleSnapshot=null,editedCandidate=null;
const worldFiles=()=>consoleSnapshot?[consoleSnapshot.file]:$('world').files;
function clearCandidate(){editedCandidate=null;$('save-edited-console').disabled=true;}
function setCandidate(bytes){if(worldFiles().length===1)editedCandidate={source:worldFiles()[0],snapshot:consoleSnapshot,bytes};}
function candidateReady(){return !!editedCandidate&&worldFiles().length===1&&editedCandidate.source===worldFiles()[0];}
function validModel(){return !!client&&models.some(m=>m.id===$('model').value);}
function describeSource(){const files=worldFiles();$('console-world-source').textContent=consoleSnapshot?'PS4: '+consoleSnapshot.name+' · snapshot protegido':files.length===1?'Arquivo ativo: '+files[0].name:files.length>1?files.length+' arquivos na fila · edição requer apenas um arquivo':'Nenhum mundo selecionado.';}
const ruleKeys=['keepinventory','dodaylightcycle','doweathercycle','mobgriefing','domobspawning','showcoordinates'];
let report={tool:'BX World Bridge',version:'5.1.0-alpha5',consoleTest:'pending',results:[]};
try{lastJob=sessionStorage.getItem('bx-last-job')||'';}catch{}
try{lastContext=JSON.parse(localStorage.getItem('bx-transfer-context')||sessionStorage.getItem('bx-last-context')||'null');if(lastContext?.transport==='chunk')lastJob=lastContext.id||lastJob;}catch{}
let savedPair=null;
try{const p=JSON.parse(localStorage.getItem('bx-pair-v1')||'null');if(p&&/^[a-f0-9]{32}$/.test(p.credential))savedPair=p;}catch{}
function savePair(value){
  try{
    if(value)localStorage.setItem('bx-pair-v1',JSON.stringify(value));
    else localStorage.removeItem('bx-pair-v1');
    savedPair=value;
    return true;
  }catch{return false;}
}
$('pair-name').value=savedPair?.name||'Meu PS4';
function consoleHardware(){
  return Bridge.hardwareProfile($('console-hardware').value||'auto',client?report.console?.hardwareClass:'unknown');
}
function chosenSimulation(value){return value==='console'?consoleHardware().simulation:value;}
function chosenFPS(value){return value==='console'||!value?consoleHardware().fps:value;}
function updateHardware(){
  const p=consoleHardware();
  report.hardwareProfile=p;
  const label={fat:'PS4 Fat',slim:'PS4 Slim',pro:'PS4 Pro',standard:'PS4 Fat/Slim',unknown:'Modelo não confirmado — referência Fat/Slim'}[p.model];
  $('hardware-note').textContent=label+' · '+({manual:'seleção manual',detected:'classe informada pelo console',fallback:'modo conservador'}[p.source])+' · simulação até '+p.simulationCap+' chunks, FPS Boost '+p.fps+'. Somente quando escolhido; resolução original preservada. Não é medição de desempenho.';
}
$('console-hardware').addEventListener('change',()=>{if(!busy){clearCandidate();runComplete=false;updateHardware();controls(false);}});
function pairControls(){
  $('saved-console').textContent=savedPair?'Console salvo: '+savedPair.name:'Nenhum console salvo neste navegador.';
  $('connect-saved').hidden=!savedPair;
  $('connect-saved').disabled=busy||!savedPair;
  $('forget-pair').hidden=!savedPair;
  $('save-pair').textContent=savedPair?'Atualizar pareamento salvo':'Salvar este PS4';
  $('save-pair').disabled=busy||!client||!report.console?.pairingSession;
  $('revoke-pairs').disabled=busy||!client||!report.console?.pairingSession;
  $('test-model').disabled=busy||!validModel();
  $('compare-native').disabled=busy||!client||!$('model').value||worldFiles().length!==1;
  $('compare-realm').disabled=busy||worldFiles().length!==1||!$('realm-reference').files.length;
  $('realm-reference').disabled=busy;
  $('open-console-world').disabled=busy||!validModel()||consoleSnapshot?.model===$('model').value;
  $('close-console-world').disabled=busy||!worldFiles().length;
  $('save-edited-console').disabled=busy||!validModel()||!candidateReady();
  $('editor-save-state').textContent=candidateReady()?'Cópia preparada. Envie ao PS4 sem selecionar o arquivo novamente.':worldFiles().length===1?'Mundo ativo. Prepare uma cópia em Editar ou Otimizar. Cada ferramenta parte da fonte ativa; a última cópia preparada será enviada.':'Escolha um único mundo para editar.';
  describeSource();
  $('test-map').disabled=busy||!worldFiles().length;
  $('prepare-copy').disabled=busy||worldFiles().length!==1;
  $('isolation-pack').disabled=busy||!isolationItems.length;
  $('isolation-copy').disabled=busy||!isolationItems.length||worldFiles().length!==1;
  $('texture-opt').disabled=busy||!$('texture-input').files.length;
  $('updates-check').disabled=busy;
  $('test-fs').disabled=busy||!client;
  $('discard-transfer').disabled=busy||!client||!report.console?.chunkBytes;
  $('pause-transfer').disabled=!uploadActive||pauseRequested;
  $('duplicate-world').disabled=busy||!validModel();
  $('repair-report').disabled=busy||worldFiles().length!==1;
  $('advanced-audit').disabled=busy||worldFiles().length!==1;
  $('auto-optimize').disabled=busy||worldFiles().length!==1;\n  $('benchmark-run').disabled=busy||worldFiles().length!==1;
  $('fps-apply').disabled=busy||worldFiles().length!==1;\n  $('benchmark-run').disabled=busy||worldFiles().length!==1;
  $('fps-profile').disabled=busy;$('fps-export').disabled=busy;
  $('region-audit').disabled=busy||worldFiles().length!==1;
  $('compare-logical').disabled=busy||worldFiles().length!==1||!$('realm-reference').files.length;
  $('map-refresh').disabled=busy||!levelScan?.chunks.length;
  $('import-assist').disabled=busy||worldFiles().length!==1;
  $('level-scan').disabled=busy||worldFiles().length!==1;
  $('player-record').disabled=busy||!levelScan?.players.length;
  $('export-record').disabled=busy||!levelScan?.players.length;
  $('apply-record').disabled=busy||!levelScan?.reconciled||levelScan?.players[Number($('player-record').value)]?.id!=='~local_player';
  $('preview-record').disabled=busy||!levelScan?.players.length;
  $('structure-scan').disabled=busy||worldFiles().length!==1;
  $('structure-export').disabled=busy||!savedTemplates.length;
  $('structure-import').disabled=busy||worldFiles().length!==1||(!$('structure-file').files.length&&!savedTemplates.length);
  $('delta-create').disabled=busy||worldFiles().length!==1||!$('delta-base').files.length;
  $('delta-restore').disabled=busy||!$('delta-base').files.length||!$('delta-file').files.length;
  $('library-persist').disabled=busy||!addonLibrary.length;
  $('library-load').disabled=busy;
  $('library-erase').disabled=busy;
  $('dimension-view').disabled=busy||!levelScan?.chunks.length;
  $('network-check').disabled=busy||!client;
  $('hash-map').disabled=busy||worldFiles().length!==1;
  $('reorder-up').disabled=busy||!isolationItems.some(p=>p.action==='disable');$('reorder-down').disabled=$('reorder-up').disabled;
  $('library-add').disabled=busy||!$('addon-files').files.length;
  $('library-clear').disabled=busy||!addonLibrary.length;
  $('forget-pair').disabled=busy;
  $('rename-pair').disabled=busy||!savedPair;
}
function status(text,error=false){$('status').textContent=text;$('status').className=error?'error':'';}\nfunction updateSystemDiagnostics(){const c=report.console||{};const lines=['Firmware: '+(c.firmware||'não informado'),'Classe de hardware: '+({pro:'PS4 Pro',standard:'PS4 Fat/Slim',unknown:'não identificada'}[c.hardwareClass]||'não informada'),'FPS do jogo: não disponível por esta API','RAM livre: não disponível por esta API','Temperatura: não disponível por esta API','Frequências CPU/GPU: não disponíveis e não modificadas'];$('system-diagnostics').textContent=lines.join('\\n');}
function largeMap(file,index){
  return file.size>Bridge.limits.input||index.total>Bridge.limits.expanded-32*1048576;
}
const removeWorldPacks=()=>$('world-packs').value==='remove';
function controls(value=busy){
  busy=value;$('console-hardware').disabled=busy;updateHardware();updateSystemDiagnostics();for(const id of ['key','connect','model','world','world-packs','backups','performance-profile','edit-name','edit-difficulty','edit-mode','edit-x','edit-y','edit-z','recover-meta','transfer-mode','copy-profile','texture-input','texture-factor','world-search','auto-backup',...ruleKeys.map(k=>'rule-'+k)])$(id).disabled=busy;
  for(const id of ['isolate-sky','addon-files','upgrade-pack','repair-case'])$(id).disabled=busy||removeWorldPacks();
  $('transfer-mode').disabled=busy||!client||!report.console?.chunkBytes;
  $('refresh').disabled=busy||!client;$('install').disabled=busy||!!consoleSnapshot||!validModel()||!worldFiles().length||runComplete;
  $('backup').disabled=busy||!validModel();
  $('restore').disabled=busy||!validModel()||!backups.length;
  $('export').disabled=busy||!client||!backups.length;
  $('stop').disabled=!queueRunning||stopQueue;$('resume').hidden=!lastJob;$('resume').disabled=busy||!client;
  pairControls();
}
function progress(record){
  if(Number.isFinite(record.confirmed)){$('network-status').textContent=(record.confirmed/1048576).toFixed(1)+' / '+(record.total/1048576).toFixed(1)+' MiB confirmados · '+(record.retries||0)+' reconexões · '+(Number.isFinite(record.rate)?record.rate.toFixed(1)+' MiB/s':'consultando rede');report.transferMetrics={confirmed:record.confirmed,total:record.total,retries:record.retries||0,rate:record.rate??null};}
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
  filterWorlds();

  $('storage-summary').textContent=models.length+' mundos CUSA00265 · '+backups.length+' backups · '+(backups.reduce((n,b)=>n+(Number(b.bytes)||0),0)/1048576).toFixed(1)+' MiB em backups listados. Espaço livre do sistema ainda não medido.';
  options('backups',backups,b=>new Date(b.created*1000).toLocaleString()+' · '+(b.bytes/1048576).toFixed(1)+' MiB · '+b.id.slice(0,8));
  $('history').replaceChildren(...history.jobs.map(job=>{
    const row=document.createElement('tr');
    for(const value of [new Date(job.started*1000).toLocaleString(),phaseLabels[job.status]||job.status,job.error||job.saveId||'Em andamento']){const td=document.createElement('td');td.textContent=value;row.appendChild(td);}return row;
  }));
  report.history=history.jobs;report.backups=backups;$('dash-worlds').textContent=String(models.length);$('dash-backups').textContent=String(backups.length);$('dash-jobs').textContent=String(history.jobs.length);controls();
}
function filterWorlds(){
  const visible=Bridge.worldSearch(models,$('world-search').value),current=models.find(w=>w.id===$('model').value);
  const selectable=current&&!visible.some(w=>w.id===current.id)?[current,...visible]:visible;
  options('model',selectable,w=>w.name+' · '+w.saveId);
  $('world-count').textContent=visible.length+' de '+models.length+' mundos compatíveis.';
}
$('world-search').addEventListener('input',()=>{filterWorlds();controls();});
$('model').addEventListener('change',()=>{if(consoleSnapshot&&consoleSnapshot.model!==$('model').value){consoleSnapshot=null;resetEditorSource();status('Referência alterada. Abra o novo mundo do PS4 para editar.');}controls();});
$('pause-transfer').addEventListener('click',()=>{if(uploadActive){pauseRequested=true;controls();status('Pausa solicitada. O bloco atual será confirmado antes de parar.');}});
function resetEditorSource(){
  savedTemplates=[];structureSource=null;levelScan=null;levelSource=null;clearCandidate();$('fps-result').textContent='';
  isolationFile=null;isolationItems=[];runComplete=false;
  for(const id of ['structure-download','structure-world-download','record-download','edited-world-download','download-copy','optimized-download','isolation-download'])$(id).hidden=true;
  for(const id of ['player-preview','entity-preview','chunk-grid','optimization-result','region-result'])$(id).textContent='';
  $('level-summary').textContent='Selecione um mundo e execute a leitura.';
  $('structure-summary').textContent='Selecione um mundo com estruturas salvas.';
}

$('open-console-world').addEventListener('click',async()=>{
  if(busy||!client)return;
  const model=$('model').value, selected=models.find(m=>m.id===model);
  if(!selected){status('Selecione o mundo instalado que deseja editar.',true);return;}
  controls(true);
  try{
    status('Criando snapshot protegido do mundo instalado…');
    const b=await client.request('backup/'+encodeURIComponent(model)+'/'+client.id(),{method:'POST',body:new Uint8Array(0),timeout:1200000});
    if(!/^[a-f0-9]{32}$/.test(b.backupId||''))throw Error('Identificador de backup inválido.');
    await lists();
    const stored=backups.find(x=>x.id===b.backupId);
    if(!stored||!Number.isFinite(stored.bytes)||stored.bytes<=0||stored.bytes>Bridge.limits.input)throw Error('Snapshot fora do limite de edição no navegador. O backup foi preservado.');
    status('Abrindo snapshot protegido no editor…');
    const data=await client.request('backupfile/'+b.backupId,{timeout:180000});
    if(!(data instanceof Uint8Array)||data.byteLength!==stored.bytes)throw Error('Snapshot incompleto. O original permanece intacto.');
    const mobile=await Bridge.exportWorld(data);
    const blob=new Blob([mobile],{type:'application/zip'});
    if(blob.size>Bridge.limits.input)throw Error('Mundo expandido acima do limite seguro de edição.');
    await Bridge.openMapFile(blob);
    resetEditorSource();$('world').value='';
    consoleSnapshot={model,name:selected.name||model,backupId:b.backupId,file:{name:'BX-console.mcworld',size:blob.size,slice:(a,z)=>blob.slice(a,z),arrayBuffer:()=>blob.arrayBuffer()}};
    $('console-world-source').textContent='Fonte: '+(selected?.name||model)+' · snapshot protegido '+b.backupId.slice(0,8);
    status('Mundo do PS4 ativo em todas as ferramentas. O original permanece intacto.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('close-console-world').addEventListener('click',()=>{
  if(busy)return;consoleSnapshot=null;$('world').value='';resetEditorSource();controls();
});
$('save-edited-console').addEventListener('click',async()=>{
  if(busy||!validModel()||!candidateReady())return;
  const candidate=editedCandidate;
  const target=candidate.snapshot?.model||$('model').value;
  if(!models.some(m=>m.id===target)){recordError(Error('Mundo de referência não está mais na lista.'));return;}
  // Use the exact source ID, independent of the import picker and its filter.
  controls(true);
  try{
    status('Gravando cópia editada como um novo mundo…');
    const blob=new Blob([candidate.bytes]),index=await Bridge.openMapFile(blob),large=largeMap(blob,index);
    const bytes=large?null:await blob.arrayBuffer();
    const {result}=await importOne(bytes,'BX-editado.mcworld',!!candidate.snapshot,large?index:null,target,true);
    clearCandidate();await lists();status('Cópia editada gravada: '+result.saveId+'. Mundo original e backup preservados.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('structure-scan').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);savedTemplates=[];structureSource=null;$('structure-download').hidden=true;
  try{const f=worldFiles()[0];savedTemplates=await Bridge.savedStructures(await f.arrayBuffer(),message=>status(message));structureSource=f;
    options('structure-select',savedTemplates.map((r,i)=>({id:String(i),name:r.key,dimensions:r.dimensions})),r=>r.name+' · '+r.dimensions.join(' × '));$('structure-select').value='0';
    $('structure-summary').textContent=savedTemplates.length+' estruturas reconhecidas. Exportação de modelos já salvos, não de regiões arbitrárias.';status('Leitura de estruturas concluída.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('structure-export').addEventListener('click',()=>{
  if(busy||worldFiles()[0]!==structureSource)return;const r=savedTemplates[Number($('structure-select').value)];if(!r)return;
  fileLink('structure-download',r.raw,'BX-estrutura-'+String($('structure-select').value)+'.mcstructure','application/octet-stream');status('Estrutura salva exportada. A importação depende de ferramenta compatível com MCSTRUCTURE; ainda não é feita pelo BX.');
});
for(const id of ['structure-file','delta-base','delta-file'])$(id).addEventListener('change',()=>controls());
$('structure-import').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);$('structure-world-download').hidden=true;
  try{const f=$('structure-file').files[0],r=savedTemplates[Number($('structure-select').value)];if(f&&f.size>2*1048576)throw Error('MCSTRUCTURE acima de 2 MiB.');
    const raw=f?new Uint8Array(await f.arrayBuffer()):r?.raw;if(!raw)throw Error('Selecione uma estrutura.');
    const copy=await Bridge.importStructureCopy(await worldFiles()[0].arrayBuffer(),raw,$('structure-name').value.trim(),message=>status(message));
    setCandidate(copy.bytes);fileLink('structure-world-download',copy.bytes,'BX-mundo-com-estrutura.mcworld','application/zip');status('Modelo salvo na cópia: '+copy.name+'. Carregue-o no jogo com bloco de estrutura; não foi colocado no terreno.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('delta-create').addEventListener('click',async()=>{
  if(busy||!$('delta-base').files.length||worldFiles().length!==1)return;controls(true);$('delta-download').hidden=true;
  try{const r=await Bridge.differentialBackup(await $('delta-base').files[0].arrayBuffer(),await worldFiles()[0].arrayBuffer(),message=>status(message));fileLink('delta-download',r.bytes,'BX-incremental.zip','application/zip');status('Backup incremental local: '+r.changed+' arquivos alterados, '+r.deleted+' removidos. Guarde a base original.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('delta-restore').addEventListener('click',async()=>{
  if(busy||!$('delta-base').files.length||!$('delta-file').files.length)return;controls(true);$('delta-restored').hidden=true;
  try{const b=await Bridge.restoreDifferential(await $('delta-base').files[0].arrayBuffer(),await $('delta-file').files[0].arrayBuffer(),message=>status(message));fileLink('delta-restored',b,'BX-restaurado.mcworld','application/zip');status('Cópia reconstruída e verificada. Importe como novo mundo.');
  }catch(e){recordError(e);}finally{controls(false);}
});
function fillCatalog(){
  const items=Bridge.itemCatalog($('catalog-search').value);
  options('catalog-item',items.map(x=>({id:x.id,max:x.max})),x=>x.id.replace('minecraft:','')+' · máximo '+x.max);
  $('catalog-summary').textContent=items.length+' resultados · catálogo inicial de itens simples. Verifique a versão do jogo.';
}
$('catalog-search').addEventListener('input',fillCatalog);
fillCatalog();
function showPlayer(){
  const i=Number($('player-record').value),r=levelScan?.players[i];
  $('player-preview').textContent=r?JSON.stringify(r.summary,null,2):'Nenhum jogador legível encontrado nas tabelas examinadas.';
}
function showDimension(){
  if(!levelScan)return;
  const dim=Number($('dimension-view').value||0),x=$('map-x').value.trim(),z=$('map-z').value.trim(),center=x!==''&&z!==''&&Number.isInteger(Number(x))&&Number.isInteger(Number(z))&&Math.abs(Number(x))<=1875000&&Math.abs(Number(z))<=1875000?[Number(x),Number(z)]:null,grid=Bridge.chunkGrid(levelScan.chunks,dim,center,Number($('map-radius').value)||12);
  $('chunk-grid').textContent=grid.grid;
  $('dimension-summary').textContent=grid.count+' chunks observados nesta dimensão'+(grid.center?' · centro '+grid.center.join(', '):'')+'. # = presente, . = não observado. Não representa o terreno.';
}
$('player-record').addEventListener('change',()=>{showPlayer();controls();});
$('dimension-view').addEventListener('change',showDimension);
$('map-refresh').addEventListener('click',showDimension);

$('level-scan').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);levelScan=null;levelSource=null;$('record-download').hidden=true;
  try{const f=worldFiles()[0],input=await f.arrayBuffer();try{const current=await Bridge.scanCurrent(input,message=>status(message));levelScan={players:current.players,entities:current.entities,chunks:current.chunks,tables:current.tables,records:current.records,limited:current.limited,warnings:current.warnings,scope:current.scope,reconciled:!current.limited};}catch(e){levelScan=await Bridge.inspectLevelRecords(input,message=>status(message));levelScan.warnings.unshift('Reconciliação recusada: '+e.message);levelScan.reconciled=false;}levelSource=f;
    const s=levelScan,dims=[...new Set(s.chunks.map(x=>x.dim))].sort((a,b)=>a-b);
    const select=$('player-record');select.replaceChildren(...s.players.map((p,i)=>{const e=document.createElement('option');e.value=String(i);e.textContent=p.id+' · sequência '+p.sequence;return e;}));select.value='0';
    const ds=$('dimension-view');ds.replaceChildren(...dims.map(dim=>{const e=document.createElement('option');e.value=String(dim);e.textContent=({0:'Overworld',1:'Nether',2:'End'})[dim]||'Dimensão '+dim;return e;}));ds.value=String(dims[0]??0);
    $('level-summary').textContent=s.tables+' tabelas · '+s.records+' registros examinados · '+s.players.length+' candidatos a jogador · '+s.entities.length+' atores legíveis · '+s.chunks.length+' chunks observados.'+(s.limited?' Análise parcial.':'')+'\n'+s.scope+'\n'+s.warnings.slice(0,8).join('\n');
    $('entity-preview').textContent=JSON.stringify(s.entities.map(e=>({id:e.id,sequence:e.sequence,name:e.summary.name,position:e.summary.position,dimension:e.summary.dimension})),null,2);
    showPlayer();showDimension();status('Leitura concluída; consulte o Advanced World Editor. Nenhum save foi alterado.');
  }catch(e){recordError(e);}finally{controls(false);}
});
async function prepareRecord(apply,preview=false){
  if(busy||!levelScan||worldFiles()[0]!==levelSource)return;
  controls(true);$('edited-world-download').hidden=true;
  try{const rec=levelScan.players[Number($('player-record').value)];if(!rec)throw Error('Selecione um registro.');
    const edits={};const num=id=>{const x=$('nbt-'+id).value.trim();return x===''?undefined:Number(x);};
    const level=num('level'),progress=num('progress'),position=['x','y','z'].map(num),health=num('health'),hunger=num('hunger');if(health!==undefined)edits.health=health;if(hunger!==undefined)edits.hunger=hunger;
    if(level!==undefined)edits.level=level;if(progress!==undefined)edits.progress=progress;
    if(position.some(v=>v!==undefined)){if(position.some(v=>v===undefined))throw Error('Preencha X, Y e Z.');edits.position=position;}
    const index=num('index'),count=num('count'),ei=num('ench-index'),el=num('ench-level'),damage=num('damage'),destination=num('destination'),action=$('nbt-action').value||'edit';
    if(action==='add'){const id=$('catalog-item').value;if(!id||count===undefined)throw Error('Selecione um item do catálogo e a quantidade.');if(index!==undefined||ei!==undefined||el!==undefined||damage!==undefined)throw Error('Limpe os campos de edição do item existente.');edits.insert={list:$('nbt-list').value,items:[{id,count}],destination};}
    else if(action==='transfer'){if([index,count,ei,el,damage,destination].some(v=>v!==undefined))throw Error('Limpe os campos de edição antes de transferir.');const donor=$('inventory-donor').files[0];if(!donor)throw Error('Selecione o mundo de origem.');const r=await Bridge.inventoryDonor(await donor.arrayBuffer(),await levelSource.arrayBuffer(),$('nbt-list').value,message=>status(message));if(!r.items.length)throw Error('Nenhum item simples elegível na origem.');edits.insert={list:$('nbt-list').value,items:r.items};report.inventoryTransfer={items:r.items.length,skipped:r.skipped};}
    else if(action!=='edit'||[index,count,ei,el,damage,destination].some(v=>v!==undefined)){if(index===undefined)throw Error('Informe o índice do item mostrado no registro.');edits.item={list:$('nbt-list').value,index,action};if(damage!==undefined)edits.item.damage=damage;if(destination!==undefined)edits.item.destination=destination;if(count!==undefined)edits.item.count=count;if(ei!==undefined||el!==undefined){if(ei===undefined||el===undefined)throw Error('Informe índice e nível do encantamento.');edits.item.enchantment={index:ei,level:el};}}
    if(preview){const raw=Bridge.editPlayerRecord(rec.raw,edits);$('player-preview').textContent=JSON.stringify(Bridge.playerSummary(raw),null,2);status('Prévia local; nenhuma alteração no mapa.');return;}
    if(apply){clearCandidate();if(!levelScan.reconciled||rec.id!=='~local_player')throw Error('Selecione o jogador local em uma leitura reconciliada.');const copy=await Bridge.writePlayerCopy(await levelSource.arrayBuffer(),rec.id,rec.sequence,edits,message=>status(message));fileLink('edited-world-download',copy.bytes,'BX-mundo-editado.mcworld','application/zip');setCandidate(copy.bytes);$('player-preview').textContent=JSON.stringify(copy.summary,null,2);status(consoleSnapshot?'Cópia editada e relida. Use Salvar cópia editada no PS4 para criar outro mundo.':'Cópia editada e relida. Baixe e importe como novo mundo para testar no PS4. Original intacto.');return;}
    const raw=Bridge.editPlayerRecord(rec.raw,edits);fileLink('record-download',raw,'BX-player-copia.nbt','application/octet-stream');
    $('player-preview').textContent=JSON.stringify(Bridge.playerSummary(raw),null,2);status('Cópia NBT exportada. Não é um .mcworld e não foi gravada no LevelDB.');
  }catch(e){recordError(e);}finally{controls(false);}
}
$('export-record').addEventListener('click',()=>prepareRecord(false));
$('preview-record').addEventListener('click',()=>prepareRecord(false,true));
$('apply-record').addEventListener('click',()=>prepareRecord(true));
async function resizeMapPNG(bytes,plan){
  const url=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));
  try{const img=new Image();img.src=url;await img.decode();if(img.naturalWidth!==plan.width*2||img.naturalHeight!==plan.height*2)throw Error('Dimensões divergentes.');
    const canvas=document.createElement('canvas');canvas.width=plan.width;canvas.height=plan.height;const ctx=canvas.getContext('2d');if(!ctx)throw Error('Canvas indisponível.');ctx.imageSmoothingEnabled=false;ctx.drawImage(img,0,0,plan.width,plan.height);
    const png=await new Promise((resolve,reject)=>canvas.toBlob(v=>v?resolve(v):reject(Error('Falha ao gerar PNG.')),'image/png'));return new Uint8Array(await png.arrayBuffer());
  }finally{URL.revokeObjectURL(url);}
}
$('fps-export').addEventListener('click',()=>{
  if(busy)return;try{const profile=chosenFPS($('fps-profile').value);fileLink('fps-download',Bridge.createFPSPack(profile),'BX-FPS-Boost-'+profile+'.mcpack','application/zip');$('fps-result').textContent='Pack gerado. A compatibilidade no PS4 ainda precisa de teste.';}catch(e){recordError(e);}
});
$('fps-apply').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);clearCandidate();$('optimized-download').hidden=true;$('fps-result').textContent='';
  try{const profile=chosenFPS($('fps-profile').value),source=await Bridge.openMapFile(worldFiles()[0]),copy=await Bridge.prepareFPSWorld(source,profile,message=>status(message));
    setCandidate(copy.bytes);fileLink('optimized-download',copy.bytes,'BX-FPS-'+profile+'.mcworld','application/zip');
    report.fpsBoost={profile,effects:copy.effects,scope:copy.scope};$('fps-result').textContent=copy.effects+' efeitos configurados. Cópia pronta para enviar ao PS4.';status(copy.scope);
  }catch(e){recordError(e);$('fps-result').textContent=e.message;}finally{controls(false);}
});
$('auto-optimize').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);clearCandidate();$('optimized-download').hidden=true;
  try{
    const file=worldFiles()[0],profile=chosenSimulation($('auto-profile').value||'lossless'),index=await Bridge.openMapFile(file);
    if(['lossless','simulation-only','simulation-pro'].includes(profile)){
      const before=await Bridge.performanceOverview(index,message=>status(message));
      const copy=await Bridge.prepareLargeMap(index,{performanceProfile:profile==='lossless'?'original':profile});
      const output=await Bridge.openMapFile(copy.bytes);
      const comparison=await Bridge.compareWorldArchives(index,output);
      if(comparison.categories.database.changed||comparison.categories.database.onlySource||comparison.categories.database.onlyReference||comparison.categories.packs.changed||comparison.categories.packs.onlySource||comparison.categories.packs.onlyReference||comparison.categories.other.onlySource||comparison.categories.other.onlyReference||comparison.categories.other.changed!==(copy.optimization.simulationChange?1:0)||comparison.examples.some(x=>x.state==='changed'&&x.path!=='level.dat'))throw Error('Cópia recusada: arquivos inesperadamente alterados.');
      report.optimized={profile,before,optimization:copy.optimization,comparison,warnings:copy.warnings};
      setCandidate(copy.bytes);$('optimization-result').textContent=JSON.stringify(report.optimized,null,2);
      fileLink('optimized-download',copy.bytes,'BX-copia-verificada.mcworld','application/zip');
      status(profile==='lossless'?'Cópia sem alterações no conteúdo (índice conferido). Diagnóstico disponível; não implica ganho de FPS.':'Simulação ajustada se necessário; índice dos demais arquivos preservado. Teste no jogo.');
      return;
    }
    if(largeMap(file,index))throw Error('Para mapas grandes use Preservação integral ou Apenas simulação.');
    const input=await file.arrayBuffer(),before=await Bridge.inspectMap(input),copy=await Bridge.prepareCopy(input,{performanceProfile:profile,optimizeTextures:profile==='original',resizeTexture:resizeMapPNG},message=>status(message));
    const after=await Bridge.inspectMap(await copy.bytes.arrayBuffer()),comparison=Bridge.comparePerformance(before.performance,after.performance);
    report.optimized={profile,comparison,textures:copy.textures,warnings:copy.warnings};setCandidate(copy.bytes);$('optimization-result').textContent=JSON.stringify(report.optimized,null,2);
    fileLink('optimized-download',copy.bytes,'BX-otimizado.mcworld','application/zip');status('Cópia otimizada preparada e verificada. '+(copy.textures?.changes?.length||0)+' PNGs reduzidos. Compare no jogo; não é medição de FPS.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('region-audit').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);
  try{const source=await Bridge.openMapFile(worldFiles()[0]),scan=await Bridge.scanCurrent(source,message=>status(message)),r=Bridge.regionSummary(scan.chunks,scan.entities);
    report.regions={...r,limited:scan.limited,warnings:scan.warnings,records:scan.records,tables:scan.tables};$('region-result').textContent=JSON.stringify(report.regions,null,2);
    status(scan.limited?'Análise parcial: limites atingidos. Nenhuma entidade removida.':'Registros reconhecidos reconciliados. Veja as regiões com mais entidades observadas.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('compare-logical').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1||!$('realm-reference').files.length)return;controls(true);
  try{const a=await Bridge.openMapFile(worldFiles()[0]),b=await Bridge.openMapFile($('realm-reference').files[0]);
    report.logicalComparison=await Bridge.compareLogicalDatabases(a,b,message=>status(message));$('native-comparison').textContent=JSON.stringify(report.logicalComparison,null,2);
    status(report.logicalComparison.equivalent?'Dados vivos equivalentes no formato reconhecido.':'Diferenças no banco; não substitua o original.',!report.logicalComparison.equivalent);
  }catch(e){recordError(e);}finally{controls(false);}
});
$('import-assist').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);
  try{const r=await Bridge.inspectMap(await worldFiles()[0].arrayBuffer(),message=>status(message)),p=r.performance,a=r.addons;
    const advice=['Confira o tamanho do arquivo e mantenha o jogo fechado.','Faça backup e importe como novo mundo.'];
    if(p.simulationDistance>4)advice.push('Experimente o perfil Apenas simulação: preserva os pacotes e facilita separar carga de simulação de carga gráfica.');
    if(a.textureReferences?.unresolvedCount)advice.push('Possíveis referências ausentes; podem existir no jogo base. Investigue quadrados rosa e preto.');
    if(p.texturePathConflicts)advice.push('Caminhos de textura repetidos entre pacotes; verifique a prioridade.');
    if(p.heavyCandidates.length)advice.push('Teste uma cópia otimizada, especialmente pacotes gráficos pesados.');
    if(a.uncertain)advice.push('Dependências ou manifestos não confirmados; não modifique a pilha automaticamente.');
    if(p.tableChecks?.suspect)advice.push('Tabelas suspeitas; confira o diagnóstico de recuperação.');
    $('assist-result').textContent=advice.join('\n');report.importAdvice=advice;status('Pré-análise concluída; não garante que o jogo carregará o mapa.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('advanced-audit').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);
  try{const r=await Bridge.advancedAudit(await worldFiles()[0].arrayBuffer(),message=>status(message));report.advancedAudit=r;status(r.count.textures+' PNGs examinados · '+r.count.duplicates+' texturas idênticas · '+r.count.particles+' arquivos de partículas · '+r.count.animations+' arquivos de animação · '+r.count.scriptPacks+' pacotes com scripts ou Script API. '+(r.limited?'Limite de diagnóstico atingido. ':'')+'\n'+r.suggestions.join('\n')+'\n'+r.scope);}
  catch(e){recordError(e);}finally{controls(false);}
});
$('network-check').addEventListener('click',async()=>{
  if(busy||!client)return;controls(true);status('Testando cinco consultas ao PS4…');
  try{const r=await client.networkCheck();report.networkCheck=r;status(r.success+' de '+r.total+' consultas respondidas · latência HTTP mediana '+(r.medianMs===null?'indisponível':r.medianMs+' ms')+'. Não é teste de velocidade de upload.',r.success!==r.total);}catch(e){recordError(e);}finally{controls(false);}
});
$('hash-map').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);
  try{const f=worldFiles()[0];if(!globalThis.crypto?.subtle)throw Error('SHA-256 indisponível nesta origem HTTP; use o CRC do diagnóstico.');if(f.size>64*1048576)throw Error('SHA-256 local limitado a 64 MiB nesta versão para evitar excesso de memória.');const hash=new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',await f.arrayBuffer()));const value=Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('');report.sourceHash={name:f.name,sha256:value};status('SHA-256 do arquivo original: '+value+' (não é verificação SHA-256 do console).');}
  catch(e){recordError(e);}finally{controls(false);}
});
$('repair-report').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);
  try{const result=await Bridge.inspectRecovery(await worldFiles()[0].arrayBuffer(),message=>status(message));report.recovery=result;
    status('Diagnóstico: '+result.count+' arquivos · '+result.bad+' suspeitas/erros. '+result.scope+'\n'+result.results.map(r=>r.file+' — '+r.status+(r.reason?' · '+r.reason:'')).join('\n'),result.bad>0);
  }catch(e){recordError(e);}finally{controls(false);}
});
function libraryStorage(action,value){
  if(!globalThis.indexedDB)return Promise.reject(Error('IndexedDB indisponível neste navegador.'));
  return new Promise((resolve,reject)=>{
    const open=globalThis.indexedDB.open('bx-world-library',1);
    open.onupgradeneeded=()=>{if(!open.result.objectStoreNames.contains('library'))open.result.createObjectStore('library');};
    open.onerror=()=>reject(Error('Não foi possível abrir a biblioteca persistente.'));
    open.onblocked=()=>reject(Error('Banco da biblioteca bloqueado.'));
    open.onsuccess=()=>{const db=open.result;try{const tx=db.transaction('library',action==='get'?'readonly':'readwrite'),store=tx.objectStore('library');
      const req=action==='get'?store.get('packs'):action==='put'?store.put(value,'packs'):store.delete('packs');let result;
      req.onsuccess=()=>{result=req.result;};tx.oncomplete=()=>{db.close();resolve(result);};tx.onerror=tx.onabort=()=>{db.close();reject(Error('Operação da biblioteca não concluída.'));};
    }catch(e){db.close();reject(e);}};
  });
}
$('library-persist').addEventListener('click',async()=>{if(busy)return;controls(true);try{await libraryStorage('put',addonLibrary.map(f=>({name:f.name,blob:f})));status('Biblioteca salva neste navegador e endereço do PS4.');}catch(e){recordError(e);}finally{controls(false);}});
$('library-load').addEventListener('click',async()=>{if(busy)return;controls(true);try{const list=await libraryStorage('get')||[];if(!Array.isArray(list)||list.length>16||list.some(x=>typeof x.name!=='string'||!(x.blob instanceof Blob))||list.reduce((n,x)=>n+x.blob.size,0)>64*1048576)throw Error('Biblioteca persistente inválida.');addonLibrary=list.map(x=>new File([x.blob],x.name));renderLibrary();status('Biblioteca recuperada.');}catch(e){recordError(e);}finally{controls(false);}});
$('library-erase').addEventListener('click',async()=>{if(busy)return;controls(true);try{await libraryStorage('delete');addonLibrary=[];renderLibrary();status('Biblioteca local removida.');}catch(e){recordError(e);}finally{controls(false);}});
function renderLibrary(){$('library-status').textContent=addonLibrary.length?addonLibrary.map(f=>f.name).join(' · '):'Biblioteca temporária vazia.';controls();}
$('library-add').addEventListener('click',()=>{
  if(busy)return;const next=[...addonLibrary,...Array.from($('addon-files').files)];if(next.length>16||next.reduce((n,f)=>n+f.size,0)>64*1048576){status('Limite da biblioteca: 16 arquivos e 64 MiB.',true);return;}addonLibrary=next;$('addon-files').value='';renderLibrary();
});
$('library-clear').addEventListener('click',()=>{addonLibrary=[];renderLibrary();});
$('addon-files').addEventListener('change',()=>controls());
for(const direction of ['up','down'])$('reorder-'+direction).addEventListener('click',async()=>{
  if(busy||!isolationFile||worldFiles()[0]!==isolationFile)return;
  const p=isolationItems.find(x=>x.action==='disable'&&'disable:'+x.id===$('isolation-pack').value);if(!p){status('Selecione um pacote ativo elegível.',true);return;}controls(true);
  try{const r=await Bridge.prepareCopy(await isolationFile.arrayBuffer(),{reorderPack:{id:p.id,direction}},message=>status(message));setCandidate(r.bytes);fileLink('isolation-download',r.bytes,'BX-ordem.mcworld','application/zip');status('Ordem alterada em nova cópia, sem sobrescrever o mapa.');}catch(e){recordError(e);}finally{controls(false);}
});
function fileLink(id,bytes,name,type){
  if(downloadURLs.has(id))URL.revokeObjectURL(downloadURLs.get(id));
  const url=URL.createObjectURL(new Blob([bytes],{type}));downloadURLs.set(id,url);$(id).href=url;$(id).download=name;$(id).hidden=false;
  if(id==='download-mobile')mobileURL=url;return url;
}
function setIsolation(file,items){
  isolationFile=file;isolationItems=items;
  const select=$('isolation-pack');
  select.replaceChildren(...items.map(p=>{const e=document.createElement('option');e.value=p.action+':'+p.id;e.textContent=(p.action==='enable'?'Ativar: ':'Desativar: ')+p.name+(p.action==='enable'?'':' · '+(p.rgbaBytes/1048576).toFixed(1)+' MiB RGBA estimados')+(p.legacySky?' · shader antigo':p.heavy?' · textura pesada':'');return e;}));
  select.value=items.length?items[0].action+':'+items[0].id:'';
  $('isolation-summary').textContent=items.length?items.length+' pacotes gráficos independentes elegíveis. Escolha um por teste.':'Nenhum pacote elegível; confira manifestos e dependências.';
}
$('isolation-copy').addEventListener('click',async()=>{
  if(busy||!isolationFile||worldFiles().length!==1||worldFiles()[0]!==isolationFile)return;
  const selected=isolationItems.find(p=>p.action+':'+p.id===$('isolation-pack').value);if(!selected)return;const id=selected.id;
  controls(true);$('isolation-download').hidden=true;
  try{
    const result=await Bridge.prepareCopy(await isolationFile.arrayBuffer(),selected.action==='enable'?{enablePack:id}:{isolatePack:id},message=>status(message));
    const changed=result.isolated||result.activated;if(!changed)throw Error('Alteração não confirmada.');
    if(isolationURL)URL.revokeObjectURL(isolationURL);
    setCandidate(result.bytes);isolationURL=fileLink('isolation-download',result.bytes,'BX-teste-'+id.slice(0,8)+'.mcworld','application/zip');
    report.isolation={name:result.name,isolated:result.isolated,activated:result.activated,warnings:result.warnings};
    status('Cópia criada com '+changed.name+(result.activated?' ativado':' desativado')+'. Importe a cópia e compare as travadas. Original preservado.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('prepare-copy').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1)return;controls(true);clearCandidate();$('download-copy').hidden=true;
  try{
    const file=worldFiles()[0],addons=[],removePacks=removeWorldPacks();let total=0;
    const index=await Bridge.openMapFile(file);
    if(largeMap(file,index)){
      const fields=['edit-name','edit-difficulty','edit-mode','edit-x','edit-y','edit-z',...ruleKeys.map(k=>'rule-'+k)];
      const packEdits=!removePacks&&(addonLibrary.length||$('addon-files').files.length||$('upgrade-pack').files[0]||$('repair-case').checked);
      if(fields.some(id=>$(id).value)||packEdits||$('recover-meta').checked||!['','original'].includes($('copy-profile').value))
        throw Error('Para mapas grandes, limpe os campos de edição e use o perfil Original. A remoção de packs continua disponível.');
      const result=await Bridge.prepareLargeMap(index,{removePacks});
      setCandidate(result.bytes);fileLink('download-copy',result.bytes,removePacks?'BX-sem-packs.mcworld':'BX-copia.mcworld','application/zip');
      status('Cópia pronta no modo para mapas grandes. '+result.warnings.join(' '));
      return;
    }

    for(const item of removePacks?[]:[...addonLibrary,...Array.from($('addon-files').files)]){total+=item.size;if(total>64*1048576||addons.length>=16)throw new Error('Selecione até 16 pacotes e 64 MiB.');addons.push(await item.arrayBuffer());}
    const edits={name:$('edit-name').value,difficulty:$('edit-difficulty').value,gameMode:$('edit-mode').value,spawnX:$('edit-x').value,spawnY:$('edit-y').value,spawnZ:$('edit-z').value,rules:Object.fromEntries(ruleKeys.map(k=>[k,$('rule-'+k).value]))};
    const upgrade=removePacks?null:$('upgrade-pack').files[0];if(upgrade&&upgrade.size>64*1048576)throw Error('Atualização acima de 64 MiB.');
    const result=await Bridge.prepareCopy(await file.arrayBuffer(),{addons,edits,removePacks,upgradePack:upgrade?await upgrade.arrayBuffer():null,repairTextureCase:!removePacks&&$('repair-case').checked,performanceProfile:chosenSimulation($('copy-profile').value),recoverMetadata:!!$('recover-meta').checked},message=>status(message));
    setCandidate(result.bytes);fileLink('download-copy',result.bytes,removePacks?'BX-sem-packs.mcworld':'BX-copia.mcworld','application/zip');
    report.lastCopy={name:result.name,changes:result.changes,addons:result.addons,removedPackEntries:result.removedPackEntries,recovery:result.recovery,optimization:result.optimization,upgrade:result.upgrade,textureFixes:result.textureFixes,warnings:result.warnings};
    status((consoleSnapshot?'Cópia pronta para salvar no PS4; ':'Cópia pronta; ')+result.changes.length+' edições, '+result.addons.length+' complementos anexados, '+result.textureFixes.length+' referências de caixa ajustadas'+(result.upgrade?' e pacote atualizado':'')+'. Baixe e selecione o novo mapa para importar. Nenhum save original foi alterado.'+(result.warnings.length?'\n'+result.warnings.join('\n'):''));
  }catch(e){recordError(e);}finally{controls(false);}
});
$('texture-input').addEventListener('change',()=>{$('texture-download').hidden=true;controls();});
$('texture-opt').addEventListener('click',async()=>{
  if(busy||!$('texture-input').files.length)return;controls(true);$('texture-download').hidden=true;let url;
  try{
    const f=$('texture-input').files[0];if(f.size>32*1048576)throw Error('PNG acima de 32 MiB.');
    const bytes=new Uint8Array(await f.arrayBuffer()),plan=Bridge.textureResizePlan(bytes,Number($('texture-factor').value));
    url=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));const image=new Image();image.src=url;await image.decode();
    if(image.naturalWidth!==plan.width*Number($('texture-factor').value)||image.naturalHeight!==plan.height*Number($('texture-factor').value))throw Error('Dimensões do PNG divergentes.');
    const canvas=document.createElement('canvas');canvas.width=plan.width;canvas.height=plan.height;const ctx=canvas.getContext('2d');if(!ctx)throw Error('Canvas indisponível.');
    ctx.imageSmoothingEnabled=false;ctx.drawImage(image,0,0,plan.width,plan.height);
    const result=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Falha ao gerar PNG.')),'image/png'));
    const out=await result.arrayBuffer();fileLink('texture-download',out,'BX-textura-'+plan.width+'x'+plan.height+'.png','image/png');
    status('PNG '+plan.width+' × '+plan.height+' preparado. RGBA estimado: '+(plan.before/1048576).toFixed(2)+' → '+(plan.after/1048576).toFixed(2)+' MiB. Teste antes de substituir a textura.');
  }catch(e){recordError(e);}finally{if(url)URL.revokeObjectURL(url);controls(false);}
});
$('updates-check').addEventListener('click',async()=>{
  if(busy)return;controls(true);$('updates-result').textContent='Consultando releases Classic…';
  let timer;
  try{
    const controller=new AbortController();timer=setTimeout(()=>controller.abort(),12000);
    const response=await fetch('https://api.github.com/repos/CT7-BX/BX-CT7.github.io/releases?per_page=100',{credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
    if(!response.ok)throw Error('GitHub indisponível: '+response.status);
    const list=await response.json(),current=report.version.split('-')[0].split('.').map(Number),compare=(a,b)=>{for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]-b[i];return 0;};
    if(!Array.isArray(list))throw Error('Resposta inválida.');
    const releases=list.flatMap(release=>{
      const match=/^bx-world-bridge-v(\d+)\.(\d+)\.(\d+)-(candidate|experimental)$/.exec(release?.tag_name||'');
      if(!match||release.draft)return [];
      const numbers=match.slice(1,4),suffix=match[4]==='candidate'?'-candidate-legacy.pkg':'.pkg';
      return release.assets?.some(asset=>asset.state==='uploaded'&&asset.name==='BX-World-Bridge-'+numbers.join('.')+suffix)?[numbers.map(Number)]:[];
    }).sort((a,b)=>compare(b,a));
    $('updates-result').textContent=!releases.length?'Nenhuma release do BX World Bridge encontrada.':compare(releases[0],current)>0?'BX World Bridge '+releases[0].join('.')+' disponível. Abra o histórico de releases para baixar.':'Nenhuma versão mais nova encontrada.';
  }catch(e){$('updates-result').textContent='Não foi possível consultar. Abra o histórico de releases manualmente.';}finally{clearTimeout(timer);controls(false);}
});
function recordError(error){
  const errors=report.errors||(report.errors=[]);errors.push({at:new Date().toISOString(),message:String(error.message||error).slice(0,500)});if(errors.length>30)errors.shift();try{localStorage.setItem('bx-error-history',JSON.stringify(errors.map(e=>({at:e.at,message:e.message.replace(/[a-f0-9]{32,}/gi,'[identificador]')}))));}catch{}$('error-center').textContent=errors.map(e=>e.at+' · '+e.message).join('\n');
  report.lastError={message:error.message,jobId:error.jobId||lastJob,record:error.record||null};
  status(error.message+(error.record?.saveId?'\nIdentificação do novo save: '+error.record.saveId:''),true);
}
async function importOne(input,name,fromBackup=false,mapIndex=null,modelOverride=null,prepared=false){
  const model=modelOverride||$('model').value;
  if(!models.some(m=>m.id===model))throw Error('Selecione um mundo de referência válido.');
  const removePacks=removeWorldPacks()&&!fromBackup&&!prepared;
  const isolateLegacySky=!!$('isolate-sky')?.checked&&!fromBackup&&!prepared&&!removePacks;
  const profile=fromBackup||prepared?'original':chosenSimulation($('performance-profile').value||'original');
  if(mapIndex&&(isolateLegacySky||!['original','simulation-only','simulation-pro'].includes(profile)))throw Error('Para mapas grandes, use Original ou Apenas simulação. Alterações de packs exigem uma cópia separada.');
  if(mapIndex&&report.console?.inputLimit!==Bridge.limits.savePayload)throw Error('Atualize o PKG Legacy para importar mapas grandes.');
  const chunkBytes=$('transfer-mode').value==='legacy'?0:(report.console?.chunkBytes||0);
  const turbo=$('transfer-mode').value==='turbo'&&!!chunkBytes;
  const compact=($('transfer-mode').value==='compact'||turbo)&&!!chunkBytes;
  const packet=await client.prepare(input,model,fromBackup,isolateLegacySky,profile,!!chunkBytes,compact,removePacks,mapIndex);
  const archiveCRC=chunkBytes||mapIndex?await Bridge.archiveFingerprint(packet.body):'';
  const baseFingerprint=mapIndex?['large-v1',archiveCRC,packet.body.size,model].join(':'):chunkBytes?['chunk-v2',archiveCRC,packet.body.size,model,isolateLegacySky?'sky-safe':'original',profile].join(':'):Bridge.crc32(input instanceof Uint8Array?input:new Uint8Array(input)).toString(16)+':'+input.byteLength+':'+model+':'+(isolateLegacySky?'sky-safe':'original')+':'+profile;
  const fingerprint=removePacks?baseFingerprint+':without-packs':baseFingerprint;
  if(lastContext?.transport==='chunk'&&['pending','uncertain'].includes(lastContext.status)&&lastContext.fingerprint!==fingerprint)throw Error('Há um envio anterior sem confirmação. Selecione o mesmo mapa, modelo e perfil, ou descarte o envio temporário explicitamente.');
  const recovery=lastContext?.fingerprint===fingerprint&&['pending','uncertain'].includes(lastContext.status);
  let job=recovery?lastContext.id:client.id();
  if(chunkBytes&&!recovery){
    const staged=await client.staged();
    if(staged.found){
      if(staged.fingerprint!==archiveCRC||staged.total!==packet.body.size||staged.model!==model||!/^[a-f0-9]{32}$/.test(staged.id))throw Error('O PS4 tem outro envio temporário. Selecione o mesmo mapa ou descarte o temporário.');
      job=staged.id;status('Envio anterior localizado no PS4: '+Math.round(100*staged.confirmed/staged.total)+'% confirmado.');
    }
  }
  remember(job);
  lastContext={id:job,fingerprint,status:'pending',transport:chunkBytes?'chunk':'legacy'};
  const saveContext=()=>{try{sessionStorage.setItem('bx-last-context',JSON.stringify(lastContext));if(chunkBytes){if(['pending','uncertain'].includes(lastContext.status))localStorage.setItem('bx-transfer-context',JSON.stringify(lastContext));else localStorage.removeItem('bx-transfer-context');}}catch{}};
  saveContext();
  report.results.push({file:name,jobId:job,worldName:packet.result.name,worldVersion:packet.result.worldVersion,templateVersion:packet.result.ps4Version,warnings:packet.result.warnings,addons:packet.result.addons,removedPackEntries:packet.result.removedPackEntries,performance:packet.result.performance,compatibility:packet.result.compatibility,archiveBytes:packet.body.size,compressionReuse:compact||!chunkBytes,status:'pending'});
  try{
    pauseRequested=false;uploadActive=!!chunkBytes;controls(true);
    const result=await client.install(model,job,packet.body,{recoverOnly:recovery,chunkBytes,fingerprint:archiveCRC,turbo,maxChunkBytes:report.console?.maxChunkBytes,shouldPause:()=>pauseRequested});
    lastContext.status='complete';saveContext();
    Object.assign(report.results[report.results.length-1],{status:result.status,saveId:result.saveId});
    return {result,warnings:packet.result.warnings};
  }catch(e){lastContext.status=e.uncertain||e.unknown?'uncertain':'error';saveContext();report.results[report.results.length-1].status=lastContext.status;throw e;}finally{uploadActive=false;pauseRequested=false;controls();}
}
async function connectConsole(token,usingSaved=false){
  if(busy)return;controls(true);client=null;consoleSnapshot=null;resetEditorSource();$('console-world-source').textContent='Fonte: arquivo local, se selecionado.';$('connected').hidden=true;
  try{
    client=new BXClient(token,{onProgress:progress});
    const info=await client.request('info');
    if(![report.version,'5.1.0-alpha3','5.1.0-alpha2','5.1.0-alpha1','5.0.3-candidate','5.0.2-candidate','5.0.1-candidate','5.0.0-candidate','4.1.4-candidate','4.1.3-candidate','4.1.2-candidate','4.1.1-candidate','4.1.0-candidate','4.0.1-candidate','4.0.0-candidate','3.5.1'].includes(info.version))throw new Error('Atualize o BX World Bridge no PS4 para conectar.');
    report.console=info;
    if(!info.chunkBytes){$('transfer-mode').value='legacy';if(lastContext?.transport==='chunk'){try{localStorage.setItem('bx-previous-chunk-context',JSON.stringify(lastContext));}catch{}lastContext=null;}}
    $('transfer-mode').disabled=!info.chunkBytes;
    for(const opt of $('transfer-mode').options||[]){opt.disabled=!info.chunkBytes&&opt.value!=='legacy';opt.hidden=opt.disabled;}
    $('pause-transfer').hidden=!info.chunkBytes;$('discard-transfer').hidden=!info.chunkBytes;
    $('transfer-note').textContent=info.chunkBytes?'Blocos de 4 MiB com retomada disponíveis; Turbo adaptável até 16 MiB nesta versão. Mantenha o aplicativo aberto; se cair, selecione o mesmo mapa, modelo e perfil.':'Envio integral pelo motor atual. Se havia envio por blocos, confira o histórico antes de importar novamente; os arquivos temporários anteriores não foram apagados.';
    $('metrics').replaceChildren(...['BX '+info.version,'Firmware '+info.firmware,info.titleId].map(text=>{const e=document.createElement('span');e.textContent=text;return e;}));
    $('diagnosis').textContent='Conexão HTTP local confirmada. Firmware '+info.firmware+'. Verificação de carregamento no Minecraft pendente.';
    await lists();$('connected').hidden=false;
    status(models.length?'PS4 conectado. Escolha os mapas ou um backup.':'Nenhum mundo CUSA00265 encontrado. Crie um no Minecraft e atualize a lista.');
  }catch(e){client=null;if(usingSaved){status('A conexão com o PS4 salvo falhou. Confira se o BX está aberto e tente Conectar ao PS4 salvo. Se continuar falhando, entre com o código atual e atualize o pareamento.',true);}else recordError(e);}finally{controls(false);}
}
$('connect').addEventListener('click',()=>connectConsole($('key').value.trim().toLowerCase()));
$('connect-saved').addEventListener('click',()=>{
  if(savedPair)return connectConsole(savedPair.credential,true);
});
$('save-pair').addEventListener('click',async()=>{
  if(busy||!client||!report.console?.pairingSession)return;
  controls(true);
  const previous=savedPair;
  try{
    const data=await client.request('pair',{method:'POST',body:new Uint8Array(0)});
    if(!/^[a-f0-9]{32}$/.test(data.credential||''))throw new Error('Credencial de pareamento inválida.');
    const next=new BXClient(data.credential,{onProgress:progress});
    const name=$('pair-name').value.trim().slice(0,50)||'Meu PS4';
    if(!savePair({credential:data.credential,name})){
      try{await next.request('forget',{method:'POST',body:new Uint8Array(0)});}catch{}
      throw new Error('O navegador não permitiu salvar o pareamento.');
    }
    client=next;report.console.pairingSession=false;$('key').value='';
    if(previous&&previous.credential!==data.credential){
      const old=new BXClient(previous.credential);
      try{await old.request('forget',{method:'POST',body:new Uint8Array(0),timeout:5000});}catch{}
    }
    status('PS4 salvo. Use Conectar ao PS4 salvo neste navegador e no mesmo endereço.');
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
$('test-map').addEventListener('click',async()=>{
  if(busy||!worldFiles().length)return;controls(true);
  const checks=[];report.mapChecks=checks;let bad=0;setIsolation(null,[]);$('isolation-download').hidden=true;
  try{
    for(const file of Array.from(worldFiles())){
      try{
        const index=await Bridge.openMapFile(file);
        if(largeMap(file,index)){
          checks.push({file:file.name,ok:true,large:true,...await Bridge.prepareLargeMap(index,{removePacks:removeWorldPacks(),verifyOnly:true})});
          continue;
        }
        const info=await Bridge.inspectMap(await file.arrayBuffer(),message=>status(message),{removePacks:removeWorldPacks()});
        checks.push({file:file.name,ok:true,...info});
        if(worldFiles().length===1)setIsolation(file,[...info.performance.isolation.map(p=>({...p,action:'disable'})),...info.addons.packs.filter(p=>info.addons.activationCandidates.includes(p.id)).map(p=>({...p,action:'enable'}))]);
      }catch(e){bad++;checks.push({file:file.name,ok:false,error:e.message});}
    }
    status(checks.map(x=>x.file+' — '+(x.ok?(x.large?'Estrutura básica válida · '+(x.expanded/1048576).toFixed(1)+' MiB descompactados · '+x.warnings.join(' '):'Estrutura válida · '+x.worldVersion+' · '+x.checked+' arquivos · '+x.tables+' tabelas · '+x.addons.packs.length+' pacotes · '+x.addons.candidates.length+' shaders de céu isoláveis · '+x.performance.heavyCandidates.length+' pacotes pesados isoláveis · '+(x.performance.databaseBytes/1048576).toFixed(1)+' MiB de banco · '+x.performance.tableChecks.passed+' índices LevelDB verificados · '+x.performance.tableChecks.suspect+' tabelas suspeitas ou não verificáveis · '+x.performance.particleFiles+' arquivos de partículas · '+x.performance.animationFiles+' arquivos de animação · '+x.addons.textureReferences.unresolvedCount+' referências não encontradas nos pacotes ativos (podem ser vanilla) · '+x.performance.texturePathConflicts+' caminhos de textura repetidos (inclui pacotes inativos) · '+(x.performance.activeRGBABytes/1048576).toFixed(1)+' MiB RGBA estimados · simulação '+(x.performance.simulationDistance??'desconhecida')+' chunks'+(x.warnings.length?' · '+x.warnings.join(' '):'')):x.error)).join('\n')+'\nNenhum mapa foi enviado ao PS4.',bad>0);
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
$('realm-reference').addEventListener('change',()=>controls());
$('compare-native').addEventListener('click',async()=>{
  if(busy||!client||!$('model').value||worldFiles().length!==1)return;
  controls(true);$('native-comparison').textContent='';
  try{
    const source=await Bridge.openMapFile(worldFiles()[0]);
    status('Criando backup somente leitura do mundo de comparação no PS4…');
    const b=await client.request('backup/'+encodeURIComponent($('model').value)+'/'+client.id(),{method:'POST',body:new Uint8Array(0),timeout:1200000});
    if(!/^[a-f0-9]{32}$/.test(b.backupId||''))throw Error('Backup inválido.');
    await lists();const stored=backups.find(x=>x.id===b.backupId);
    if(!stored||!Number.isFinite(stored.bytes)||stored.bytes<=0||stored.bytes>Bridge.limits.input)throw Error('Backup acima do limite de leitura no navegador. A cópia ficou no PS4.');
    const data=await client.request('backupfile/'+b.backupId,{timeout:180000});
    if(!(data instanceof Uint8Array)||data.length!==stored.bytes)throw Error('Backup recebido incompleto.');
    const reference=await Bridge.openMapFile(new Blob([data],{type:'application/zip'}));
    const result=await Bridge.compareWorldArchives(source,reference,message=>status(message));
    report.nativeComparison={reference:'PS4',...result};$('native-comparison').textContent=JSON.stringify(report.nativeComparison,null,2);
    status('Comparação com o mundo do PS4 concluída. Nenhum save original alterado.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('compare-realm').addEventListener('click',async()=>{
  if(busy||worldFiles().length!==1||!$('realm-reference').files.length)return;
  controls(true);$('native-comparison').textContent='';
  try{
    const source=await Bridge.openMapFile(worldFiles()[0]),reference=await Bridge.openMapFile($('realm-reference').files[0]);
    const result=await Bridge.compareWorldArchives(source,reference,message=>status(message));
    report.realmComparison={reference:'Arquivo indicado pelo usuário como referência Realms',...result};
    $('native-comparison').textContent=JSON.stringify(report.realmComparison,null,2);
    status('Comparação de referência concluída. A origem Realms não é certificada pelo arquivo.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('test-model').addEventListener('click',async()=>{
  if(busy||!validModel())return;controls(true);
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
for(const id of ['world','world-packs','performance-profile','isolate-sky'])$(id).addEventListener('change',()=>{runComplete=false;$('queue').replaceChildren();if(id==='world') {consoleSnapshot=null;resetEditorSource();}if(id==='world'||id==='world-packs'){if(id==='world-packs')$('download-copy').hidden=true;setIsolation(null,[]);$('isolation-download').hidden=true;if(isolationURL){URL.revokeObjectURL(isolationURL);isolationURL='';}}controls();});
$('stop').addEventListener('click',()=>{if(!queueRunning)return;stopQueue=true;controls();status('A fila vai parar após a conclusão do mapa atual.');});
$('install').addEventListener('click',async()=>{
  if(busy||!client||runComplete||!models.length)return;
  if(consoleSnapshot)return;const files=Array.from(worldFiles());if(!files.length)return;
  stopQueue=false;runComplete=false;queueRunning=true;controls(true);$('queue').replaceChildren();let done=0;
  try{
    for(const file of files){
      if(stopQueue)break;
      const item=document.createElement('li');item.textContent=file.name+' — preparando';$('queue').appendChild(item);
      try{
        const index=await Bridge.openMapFile(file),large=largeMap(file,index);
        if($('auto-backup').checked&&done===0&&!(lastContext?.transport==='chunk'&&['pending','uncertain'].includes(lastContext.status))){status('Criando backup do modelo antes da importação…');await client.request('backup/'+encodeURIComponent($('model').value)+'/'+client.id(),{method:'POST',body:new Uint8Array(0),timeout:1200000});}
        const {result,warnings}=await importOne(large?null:await file.arrayBuffer(),file.name,false,large?index:null);
        done++;item.textContent=file.name+' — gravado: '+result.saveId+(warnings.length?' · '+warnings.join(' '):'');
      }catch(e){item.textContent=file.name+' — '+e.message;throw e;}
    }
    runComplete=true;await lists();
    status(done+' de '+files.length+' mapa(s) gravado(s).'+(stopQueue?' A fila foi parada.':'')+'\nFeche o BX no PS4 e abra o Minecraft para testar os novos mundos.');
  }catch(e){recordError(e);try{await lists();}catch{}}finally{queueRunning=false;controls(false);}
});
$('discard-transfer').addEventListener('click',async()=>{
  if(busy||!client||!report.console?.chunkBytes)return;controls(true);
  try{await client.request('transfer-discard',{method:'POST',body:new Uint8Array(0)});
    if(lastContext?.transport==='chunk'){lastContext=null;lastJob='';try{sessionStorage.setItem('bx-last-context','null');sessionStorage.setItem('bx-last-job','');localStorage.removeItem('bx-transfer-context');}catch{}}
    status('Somente o envio temporário foi descartado. Nenhum mundo instalado foi apagado.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('resume').addEventListener('click',async()=>{
  if(busy||!client||!lastJob)return;controls(true);
  try{const result=await client.resume(lastJob);if(lastContext?.id===lastJob){lastContext.status='complete';try{sessionStorage.setItem('bx-last-context',JSON.stringify(lastContext));if(lastContext.transport==='chunk')localStorage.removeItem('bx-transfer-context');}catch{}}status('Gravação confirmada pelo console: '+result.saveId+'\nAbra o Minecraft para testar o mundo.');await lists();}catch(e){recordError(e);}finally{controls(false);}
});
$('duplicate-world').addEventListener('click',async()=>{
  if(busy||!validModel()||!$('model').value)return;controls(true);
  try{
    status('Criando backup de segurança do mundo selecionado…');
    const b=await client.request('backup/'+encodeURIComponent($('model').value)+'/'+client.id(),{method:'POST',body:new Uint8Array(0),timeout:1200000});
    const data=await client.request('backupfile/'+b.backupId,{timeout:180000});
    if(!(data instanceof Uint8Array))throw Error('Backup não retornado.');
    const {result}=await importOne(data,'duplicação-'+b.backupId,true);await lists();status('Mundo duplicado em novo save: '+result.saveId+'. Backup original mantido.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('backup').addEventListener('click',async()=>{
  if(busy||!validModel())return;controls(true);$('download-backup').hidden=true;
  try{
    status('Criando uma cópia completa no PS4…');
    const result=await client.request('backup/'+encodeURIComponent($('model').value)+'/'+client.id(),{method:'POST',body:new Uint8Array(0),timeout:1200000});
    $('download-backup').href=client.route('backupfile/'+result.backupId);$('download-backup').download='BX-backup-'+result.backupId+'.zip';$('download-backup').hidden=false;
    await lists();$('backups').value=result.backupId;status('Backup guardado no PS4. Toque em “Baixar backup ZIP” para guardar outra cópia no celular.');
  }catch(e){recordError(e);}finally{controls(false);}
});
$('restore').addEventListener('click',async()=>{
  if(busy||!validModel()||!$('backups').value)return;controls(true);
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
window.addEventListener('pagehide',()=>{for(const url of downloadURLs.values())URL.revokeObjectURL(url);downloadURLs.clear();});
$('theme-mode').addEventListener('change',()=>{const mode=$('theme-mode').value;document.documentElement?.setAttribute('data-theme',mode);try{localStorage.setItem('bx-theme',mode);}catch{}});
try{const mode=localStorage.getItem('bx-theme');if(mode==='light'||mode==='dark'){$('theme-mode').value=mode;document.documentElement?.setAttribute('data-theme',mode);}}catch{}
try{const saved=JSON.parse(localStorage.getItem('bx-error-history')||'[]');if(Array.isArray(saved)){report.errors=saved.filter(e=>typeof e?.at==='string'&&typeof e?.message==='string').slice(-30);$('error-center').textContent=report.errors.map(e=>e.at+' · '+e.message).join('\n');}}catch{}
const pages=['home','import','edit','backup','performance','more'];
function showPage(page){
  if(!pages.includes(page))return;
  for(const section of document.querySelectorAll?.('[data-page]')||[])section.hidden=!section.dataset.page.split(' ').includes(page);
  for(const key of pages){const button=$('nav-'+key);button.className='secondary'+(key===page?' active':'');button.setAttribute?.('aria-pressed',String(key===page));}
}
for(const page of pages)$('nav-'+page).addEventListener('click',()=>showPage(page));
document.addEventListener?.('click',event=>{
  const link=event.target.closest?.('a[href^="#"]');if(!link)return;
  const target=$(link.getAttribute('href').slice(1)),section=target?.closest?.('[data-page]');
  if(section){event.preventDefault();showPage(section.dataset.page.split(' ')[0]);target.scrollIntoView?.({block:'start'});}
});
$('benchmark-run').addEventListener('click',async()=>{if(busy||worldFiles().length!==1)return;controls(true);const started=performance.now();$('benchmark-result').textContent='Analisando arquivos e tabelas do mundo…';try{const file=worldFiles()[0],result=await Bridge.inspectMap(file,phase=>status(phase));const elapsed=performance.now()-started;const output={type:'world-structure-diagnostic',scope:'browser-file-analysis-not-game-benchmark',file:file.name,sizeMiB:Number((file.size/1048576).toFixed(2)),analysisMilliseconds:Math.round(elapsed),worldVersion:result.worldVersion,checkedFiles:result.checked,expandedBytes:result.expanded,databaseBytes:result.performance.databaseBytes,databaseTables:result.performance.databaseTables,activeTextures:result.performance.activeTextureCount,textureBytesRGBAEstimate:result.performance.activeTextureRGBABytes,particleFiles:result.performance.particleFiles,animationFiles:result.performance.animationFiles,simulationDistance:result.performance.simulationDistance,textureConflicts:result.performance.texturePathConflicts,warnings:result.warnings};report.benchmark=output;$('benchmark-result').textContent=JSON.stringify(output,null,2);status('Diagnóstico concluído. Os números descrevem o arquivo, não FPS nem latência do Minecraft.');}catch(e){$('benchmark-result').textContent='Diagnóstico não concluído: '+e.message;status(e.message,true);}finally{controls(false);}});\nshowPage('home');
controls(false);
const autoConnect=savedPair&&!$('key').value?connectConsole(savedPair.credential,true):Promise.resolve();
window.addEventListener('pageshow',event=>{
  if(event.persisted&&savedPair&&!$('key').value)connectConsole(savedPair.credential,true);
});
