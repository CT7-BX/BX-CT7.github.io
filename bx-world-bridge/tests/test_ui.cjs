/* SPDX-License-Identifier: GPL-3.0-or-later
 * Controller integration uses the real ZIP/NBT core and HTTP client.
 * Simulated native acknowledgements do not constitute PS4 execution tests.
 */
async function runUITests(fs,vm,platform,root) {
  const [core,transport,ui]=await Promise.all(['core.js','client.js','ui.js'].map(n=>fs.readFile(root+'/web/'+n,'utf8')));
  const header=await fs.readFile(root+'/native/bx_startup.h','utf8');
  const consoleVersion=/#define BX_VERSION "([^"]+)"/.exec(header)[1];
  const bytes=async name=>new Uint8Array(await fs.readFile(root+'/tests/test-data/'+name));
  const world=await bytes('world.mcworld'),newer=await bytes('newer.mcworld'),donor=await bytes('template.zip'),backup=await bytes('console-backup.zip');
  const model='BedrockWorldabc123XYZ0@P1',key='0123456789abcdef0123456789abcdef';
  let checks=0;const check=(v,m)=>{if(!v)throw new Error(m);checks++;};
  function setup(mode='success',persistent=new Map(),paired=new Set()){
    const nodes=new Map(),requests=[],jobs=new Map(),blobs=new Map(),saved=new Map(),uploads=[];let sends=0,api,clicked;
    let stored=mode==='empty'?[]:[{id:'a'.repeat(32),created:1,bytes:backup.length}];
    function element(id='') {return {id,value:'',textContent:'',className:'',hidden:false,disabled:false,files:[],events:{},children:[],addEventListener(n,f){this.events[n]=f;},appendChild(x){this.children.push(x);},replaceChildren(...x){this.children=x;if(['model','backups','editor-world'].includes(id))this.value=x[0]?.value||'';},click(){clicked=this;}};}
    const node=id=>{if(!nodes.has(id))nodes.set(id,element(id));return nodes.get(id);};
    const json=value=>({ok:true,headers:{get:()=> 'application/json'},json:async()=>value});
    const file=value=>({ok:true,headers:{get:()=> 'application/zip'},arrayBuffer:async()=>value.buffer.slice(value.byteOffset,value.byteOffset+value.length)});
    function XHR(){this.upload={};this.open=(method,path)=>{this.path=path;requests.push({method,path});};this.setRequestHeader=()=>{};this.send=async data=>{
      data=new Uint8Array(await data.arrayBuffer());
      sends++;const id=this.path.split('/').pop();const zip=api.openZip(data);uploads.push(zip);
      check(zip.entries.has('level.dat')&&zip.entries.has('db/CURRENT'),'Native upload must be a flat Bedrock world');
      check(![...zip.entries.keys()].some(p=>p.startsWith('PS4/')),'USB export folders must not be sent to native installer');
      const record=mode==='server-error'?{ok:true,found:true,jobId:id,status:'error',installed:false,error:'Native write failed',saveId:'BedrockWorldpartial@P1'}:{ok:true,found:true,jobId:id,status:'complete',installed:true,saveId:'BedrockWorldnew'+sends+'@P1',started:10,progress:100};
      if(mode!=='network-before-job')jobs.set(id,record);
      if(mode==='stop')node('stop').events.click();
      this.upload.onprogress({lengthComputable:true,loaded:data.length,total:data.length});
      if(mode==='network-after-write'||mode==='network-before-job'){this.onerror();return;}
      this.status=200;this.responseText=JSON.stringify(record);this.onload();
    };}
    const fetch=async(path,opts={})=>{
      requests.push({method:opts.method||'GET',path});
      const token=path.split('/')[2],route=path.slice(('/api/'+token+'/').length);
      if(token!==key&&!paired.has(token))return {ok:false};
      if(route==='pair'&&token===key){const credential=(paired.has('b'.repeat(32))?'c':'b').repeat(32);paired.add(credential);return json({ok:true,credential});}
      if(route==='forget'&&token!==key){paired.delete(token);return json({ok:true});}
      if(route==='revoke-all'&&token===key){paired.clear();return json({ok:true});}
      if(route==='info')return json({ok:true,version:mode==='recovery-console'?'3.5.1':consoleVersion,firmware:'13.53',titleId:'CUSA00265',pairingSession:token===key});
      if(route==='worlds')return json({ok:true,worlds:mode==='empty'?[]:[{id:model,name:'Meu modelo',saveId:model}]});
      if(route==='fscheck')return json({ok:true,passed:true,stage:'complete',errno:0});
      if(route==='history')return json({ok:true,jobs:[...jobs.values()]});
      if(route==='backups')return json({ok:true,backups:stored});
      if(route.startsWith('template/'))return mode==='model-error'?json({ok:false,error:'MODELO_MONTAGEM: falha simulada'}):file(donor);
      if(route.startsWith('backupfile/'))return file(backup);
      if(route.startsWith('backup/')){const id=route.split('/').pop();stored.push({id,created:2,bytes:backup.length});return json({ok:true,backupId:id});}
      if(route.startsWith('job/'))return json(jobs.get(route.slice(4))||{ok:true,found:false});
      throw new Error('Unexpected request: '+route);
    };
    const context=vm.createContext({...platform,dispatchFetch:fetch,XMLHttpRequest:XHR,
      setTimeout:(fn,ms)=>{const t=setTimeout(fn,ms);if(ms>=10000)t.unref?.();return t;},clearTimeout,setInterval,clearInterval,
      document:{getElementById:node,createElement:()=>element()},window:{addEventListener(){}},location:{hash:'',pathname:'/'},history:{replaceState(){}},
      sessionStorage:{getItem:k=>saved.get(k)||null,setItem:(k,v)=>saved.set(k,v)},
      localStorage:{getItem:k=>persistent.get(k)||null,setItem:(k,v)=>persistent.set(k,v),removeItem:k=>persistent.delete(k)},
      URL:{createObjectURL:blob=>{const id='blob:'+blobs.size;blobs.set(id,blob);return id;},revokeObjectURL(){}},
    });
    // Browsers require the Window receiver; a receiver-insensitive mock hid the pairing defect.
    vm.runInContext("globalThis.fetch=function(...args){if(this!==globalThis)throw new TypeError('Can only call Window.fetch on instances of Window');return dispatchFetch(...args);};",context);
    vm.runInContext(core+'\nglobalThis.api=Bridge;\n'+transport+'\nglobalThis.Client=BXClient;\n'+ui,context);api=context.api;
    return {node,requests,jobs,blobs,saved,api,uploads,ready:vm.runInContext('autoConnect',context),Client:context.Client,click:async id=>node(id).events.click(),select:async(data=world)=>{node('world').files=[{name:'Mapa.mcworld',size:data.length,slice:(start,end)=>new Blob([data.subarray(start,end)]),arrayBuffer:async()=>data.buffer.slice(data.byteOffset,data.byteOffset+data.length)}];await node('world').events.change();},get sends(){return sends;},get clicked(){return clicked;}};
  }
  async function connect(t){t.node('key').value=key;await t.click('connect');}
  let t=setup();await connect(t);check(!t.node('connected').hidden,'Pairing opens the dashboard with a Window receiver required by browser fetch');check(t.node('metrics').children.some(e=>e.textContent.includes('13.53')),'Firmware is informational and shown');
  await t.select();t.node('world').files.push({...t.node('world').files[0],name:'Segundo.mcworld'});await t.click('install');
  check(t.sends===2&&t.jobs.size===2,'Two queued worlds have distinct operation IDs and one POST each');
  check(t.node('status').textContent.includes('2 de 2'),'Queue reports both native confirmations');check(t.node('install').disabled,'Completed queue cannot be submitted by a repeated click');
  await t.click('report');const report=JSON.parse(await t.blobs.get(t.clicked.href).text());
  check(report.results.length===2&&report.console.firmware==='13.53','Diagnostic has results and console information');check(!JSON.stringify(report).includes(key),'Pairing credential must not appear in exported diagnostic');
  t.node('world').files.splice(1);await t.click('compare-native');
  check(t.node('native-comparison').textContent.includes('database')&&t.sends===2,'Native comparison reads backup without import');
  await t.click('backup');check(!t.node('download-backup').hidden&&t.node('download-backup').href.includes('/backupfile/'),'Backup yields a local download link');
  await t.click('export');const exported=new Uint8Array(await t.blobs.get(t.node('download-mobile').href).arrayBuffer());const mobile=t.api.openZip(exported);
  check(mobile.entries.has('level.dat')&&!mobile.entries.has('sce_sys/param.sfo'),'Mobile export strips Sony metadata');
  await t.click('restore');check(t.sends===3&&t.node('status').textContent.includes('novo mundo'),'Backup restore uses another new-world import');
  t=setup();await connect(t);await t.select();await t.click('install');
  check(t.uploads[0].entries.has('world_behavior_packs.json'),'Keep is the default for the import queue');
  t.node('world-packs').value='remove';await t.node('world-packs').events.change();
  await t.click('prepare-copy');
  const cleanCopy=t.api.openZip(await t.blobs.get(t.node('download-copy').href).arrayBuffer());
  check(!cleanCopy.entries.has('world_behavior_packs.json')&&cleanCopy.entries.has('db/CURRENT'),'Editor download honors pack removal');
  await t.click('test-map');check(t.node('status').textContent.includes('Cópia sem pacotes'),'Preflight describes the selected copy');
  await t.click('install');
  check(!t.uploads[1].entries.has('world_behavior_packs.json')&&t.jobs.size===2,'Changing pack policy opens a new queue and uploads the stripped copy');
  await t.click('restore');
  const originalBackup=t.api.openZip(backup);
  check(t.uploads[2].entries.has('world_behavior_packs.json')===originalBackup.entries.has('world_behavior_packs.json'),'Backup restore ignores the queue pack choice');
  t=setup();await connect(t);
  check(!t.node('open-console-world').disabled,'Installed world uses the shared reference picker');
  t.node('world-search').value='no matching model';await t.node('world-search').events.input();
  await t.click('open-console-world');
  check(t.node('console-world-source').textContent.includes('snapshot protegido'),'Installed world opens from a protected snapshot');
  check(!t.node('prepare-copy').disabled&&t.node('install').disabled,'Snapshot enables editing but not the ordinary import queue');
  check(t.sends===0,'Opening installed world must not write a new save');
  await t.click('nav-performance');check(!t.node('auto-optimize').disabled,'Optimizer shares the installed source');
  await t.click('nav-more');check(!t.node('repair-report').disabled,'Diagnostics share the installed source');
  await t.click('nav-edit');
  t.node('edit-name').value='Copia editada';
  await t.click('prepare-copy');
  check(!t.node('save-edited-console').disabled,'Prepared metadata copy can be sent to PS4');
  await t.click('save-edited-console');
  check(t.sends===1&&t.node('status').textContent.includes('Original')===false&&t.node('status').textContent.includes('backup preservados'),'Explicit save creates a new world and preserves original');
  await t.click('close-console-world');
  check(t.node('prepare-copy').disabled&&t.node('save-edited-console').disabled,'Closing the snapshot clears editing source and candidate');
  t=setup();await connect(t);await t.select();
  check(t.node('console-world-source').textContent.includes('Mapa.mcworld'),'Local selection appears in shared workspace');
  await t.click('nav-edit');t.node('edit-name').value='Local edit';await t.click('prepare-copy');
  check(!t.node('save-edited-console').disabled,'Prepared local copy can be sent without reselecting');
  await t.click('save-edited-console');check(t.sends===1,'Local edited copy uploads directly');
  t=setup('recovery-console');await connect(t);
  check(!t.node('connected').hidden,'Recovery receiver 3.5.1 stays compatible with the new editor');
  t=setup('network-after-write');await connect(t);await t.select();await t.click('install');
  check(t.sends===1&&t.node('status').textContent.includes('1 de 1'),'Network loss after write recovers the durable receipt without another POST');
  t=setup('network-before-job');await connect(t);await t.select();await t.click('install');
  check(t.sends===1&&t.node('status').className==='error','An unconfirmed operation must not be blindly submitted again');
  check(!t.node('resume').hidden,'Recovery control retains the last operation identity');
  await t.click('install');check(t.sends===1,'Repeating an unconfirmed queue consults its existing operation and does not POST again');
  t=setup('server-error');await connect(t);await t.select();await t.click('install');
  check(t.node('status').className==='error'&&t.node('status').textContent.includes('Native write failed'),'Native failure is not displayed as completed');
  t=setup('stop');await connect(t);await t.select();t.node('world').files.push({...t.node('world').files[0],name:'Not sent.mcworld'});await t.click('install');
  check(t.sends===1&&t.node('status').textContent.includes('fila foi parada'),'Stopping a queue finishes its current writer and sends no next map');
  t=setup();await connect(t);await t.select(newer);await t.click('install');check(t.sends===0&&t.node('status').className==='error','Version check rejects a newer map before upload');
  t=setup('empty');await connect(t);check(t.node('install').disabled&&t.node('status').textContent.includes('Nenhum mundo'),'No donor world disables import with a useful explanation');
  t=setup();t.node('key').value='invalid';await t.click('connect');check(t.requests.length===0,'Invalid credentials never start an operation');
  const persist=new Map(),paired=new Set();
  t=setup('success',persist,paired);await connect(t);await t.click('test-model');
  check(t.node('status').textContent.includes('Modelo lido com sucesso')&&t.node('status').textContent.includes('world/level.dat_old'),'Model diagnostic exposes discovered path and fallback');
  t.node('pair-name').value='PS4 Quarto';await t.click('save-pair');check(persist.has('bx-pair-v1')&&paired.size===1,'Explicit opt-in persists a distinct credential');check(JSON.parse(persist.get('bx-pair-v1')).name==='PS4 Quarto','Initial console nickname preserved');
  t.node('pair-name').value='PS4 Sala';await t.click('rename-pair');check(JSON.parse(persist.get('bx-pair-v1')).name==='PS4 Sala','Console nickname persists');
  t=setup('success',persist,paired);await t.ready;check(!t.node('connected').hidden&&t.requests[0].path.includes('b'.repeat(32)),'Reload reconnects automatically with saved credential');
  check(!t.node('connect-saved').hidden&&!t.node('connect-saved').disabled,'Saved console shows its own connection button');
  t.node('key').value='incorrect manual input';await t.click('connect-saved');
  check(!t.node('connected').hidden&&t.requests.at(-1).path.includes('b'.repeat(32)),'Saved button ignores the code field');
  await t.click('forget-pair');check(!persist.has('bx-pair-v1')&&paired.size===0,'Forget revokes server token and local credential');
  t=setup('success',persist,paired);await connect(t);await t.click('save-pair');await connect(t);await t.click('revoke-pairs');
  check(!persist.has('bx-pair-v1')&&paired.size===0,'Session code revokes every remembered device');
  t=setup('model-error');await connect(t);await t.click('test-model');check(t.node('status').textContent.includes('MODELO_MONTAGEM'),'Distinct mount diagnostic reaches browser');
  t=setup('success',persist,paired);await connect(t);await t.click('save-pair');
  paired.clear();t=setup('success',persist,paired);await t.ready;
  check(t.node('connected').hidden&&t.node('status').className==='error','Revoked saved credentials never open dashboard');
  await connect(t);check(!t.node('connected').hidden,'Current console code restores access after revoked automatic pairing');
  check(!t.node('save-pair').disabled,'Current session can replace a stale saved pairing');
  await t.click('save-pair');
  check(paired.size===1&&t.node('key').value==='','Replacing stale pairing refreshes browser credentials');
  t=setup('success',persist,paired);await t.ready;
  check(!t.node('connected').hidden,'Replacement reconnects without the current code');
  await connect(t);await t.click('revoke-pairs');check(!persist.has('bx-pair-v1'),'Revoke clears stale browser state');
  t=setup('model-error');await connect(t);await t.select();await t.click('test-map');
  check(t.sends===0&&t.node('status').textContent.includes('Estrutura válida'),'Map preflight works despite inaccessible console model');
  check(t.node('isolation-copy').disabled,'Unknown active pack blocks isolation in UI');
  await t.click('test-fs');check(t.node('status').textContent.includes('aprovado'),'Storage test presents result');
  let injectedCalls=0;
  const injected=new t.Client(key,{fetch:async(path,options)=>{injectedCalls++;return {ok:true,headers:{get:()=> 'application/json'},json:async()=>({ok:true,path,method:options.method})};}});
  const injectedResult=await injected.request('info');
  check(injectedCalls===1&&injectedResult.path==='/api/'+key+'/info'&&injectedResult.method==='GET','Injected transports still receive the correct route and request options');
  const offsets=[];let confirmed=0,dropped=false,commits=0,statusCalls=0;const body=new Blob([new Uint8Array(4*1048576+7)]);
  const chunkClient=new t.Client(key,{delay:async()=>{},fetch:async(path,opts)=>{const route=path.slice(('/api/'+key+'/').length);let result;if(route.startsWith('job/'))result={ok:true,found:false};else if(route.startsWith('transfer/')){statusCalls++;result={ok:true,confirmed};}else if(route.startsWith('chunk/')){const pieces=route.split('/'),offset=Number(pieces[5]);offsets.push(offset);check(offset===confirmed,'Only the next confirmed block is sent');confirmed+=opts.body.size;if(!dropped){dropped=true;throw Error('response lost after durable write');}result={ok:true,confirmed};}else if(route.startsWith('commit/')){commits++;result={ok:true,status:'complete',installed:true};}else throw Error(route);return {ok:true,headers:{get:()=> 'application/json'},json:async()=>result};}});
  await chunkClient.install(model,'c'.repeat(32),body,{chunkBytes:4*1048576,fingerprint:'deadbeef'});
  check(offsets.length===2&&offsets[0]===0&&offsets[1]===4*1048576&&commits===1&&statusCalls===2,'Lost acknowledgement resumes next block; status queried only initially and after error');
  const sizes=[];let turboConfirmed=0,lost=false;const turboBody=new Blob([new Uint8Array(20*1048576+7)]);
  const turboClient=new t.Client(key,{delay:async()=>{},fetch:async(path,opts)=>{const route=path.slice(('/api/'+key+'/').length);let r;
    if(route.startsWith('job/'))r={ok:true,found:false};else if(route.startsWith('transfer/'))r={ok:true,confirmed:turboConfirmed};else if(route.startsWith('chunk/')){sizes.push(opts.body.size);if(!lost){lost=true;throw Error('simulated network failure');}turboConfirmed+=opts.body.size;r={ok:true,confirmed:turboConfirmed};}else if(route.startsWith('commit/'))r={ok:true,status:'complete',installed:true};else throw Error(route);
    return {ok:true,headers:{get:()=> 'application/json'},json:async()=>r};}});
  await turboClient.install(model,'e'.repeat(32),turboBody,{chunkBytes:4*1048576,maxChunkBytes:16*1048576,turbo:true,fingerprint:'deadbeef'});
  check(sizes[0]===16*1048576&&sizes[1]===8*1048576&&turboConfirmed===turboBody.size,'Turbo shrinks after connection failure and completes');
  const stagedClient=new t.Client(key,{fetch:async(path)=>{check(path.endsWith('/transfer-status'),'Staging lookup route');return {ok:true,headers:{get:()=> 'application/json'},json:async()=>({ok:true,found:true,confirmed:4*1048576,total:4*1048576+7})};}});
  check((await stagedClient.staged()).found,'Server staging can be discovered independently of browser');
  let pausedPosts=0;const pausedClient=new t.Client(key,{delay:async()=>{},fetch:async(path)=>{if(path.includes('/chunk/'))pausedPosts++;const value=path.includes('/job/')?{ok:true,found:false}:{ok:true,confirmed:0};return {ok:true,headers:{get:()=> 'application/json'},json:async()=>value};}});
  let paused=false;try{await pausedClient.install(model,'d'.repeat(32),body,{chunkBytes:4*1048576,fingerprint:'deadbeef',shouldPause:()=>true});}catch(e){paused=e.paused===true&&e.uncertain===true;}
  check(paused&&pausedPosts===0,'Pause preserves receipt context and does not send the next block');
  const net=await new t.Client(key,{fetch:async()=>({ok:true,headers:{get:()=> 'application/json'},json:async()=>({ok:true})})}).networkCheck();check(net.success===5&&net.samples.length===5,'Five network probes reported');
  const reduced=await t.Client.prototype.prepare.call({request:async()=>donor,progress:()=>{}},world,model,false,false,'original',true);
  const legacy=await t.Client.prototype.prepare.call({request:async()=>donor,progress:()=>{}},world,model,false,false,'original',false);
  const original=t.api.openZip(world),legacyZip=t.api.openZip(await legacy.body.arrayBuffer());
  for(const [path,e] of original.entries){if(path.endsWith('/')||!legacyZip.entries.has(path))continue;const out=legacyZip.entries.get(path);check(out.crc===e.crc&&out.size===e.size,'Legacy compression reuse preserves '+path);}
  check([...legacyZip.entries.values()].some(e=>e.method===8),'Legacy upload reuses verified deflate entries');
  const reducedZip=t.api.openZip(await reduced.body.arrayBuffer());check(reducedZip.entries.has('level.dat')&&!reducedZip.entries.has('sce_sys/param.sfo'),'Chunk archive omits redundant model metadata');
  return {checks,status:'passed',scope:'Queue, backup/restore, mobile export, recovery and diagnostic controller; no real PS4 execution'};
}
if(typeof module!=='undefined')module.exports=runUITests;
if(typeof require!=='undefined'&&require.main===module){runUITests(require('node:fs/promises'),require('node:vm'),{TextEncoder,TextDecoder,Uint8Array,Uint32Array,DataView,ArrayBuffer,Blob,DecompressionStream,AbortController,crypto:require('node:crypto').webcrypto},require('node:path').join(__dirname,'..')).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});}
