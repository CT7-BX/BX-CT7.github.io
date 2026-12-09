// Run after python3 test-fixtures.py, using Node 20+.
// Fixtures validate packaging and rejection paths, not Minecraft chunk validity.
async function runBridgeTests(api, fs, folder) {
  const read=async n=>new Uint8Array(await fs.readFile(folder+'/'+n));
  let checks=0;
  const check=(v,m)=>{if(!v)throw new Error(m);checks++;};
  const rejects=async (fn,word)=>{try{await fn();}catch(e){check(e.message.includes(word),'Expected '+word+', got '+e.message);return;}throw new Error('Expected rejection: '+word);};
  const w=await read('world.mcworld'),s=await read('save.zip'),expect=JSON.parse(await fs.readFile(folder+'/expected.json','utf8'));
  const result=await api.inspect(w,s);
  check(result.compatibility.database.verified&&result.compatibility.database.count>0,'Import confirms original DB checksums');
  const altered=new Map(result.files);altered.set('db/CURRENT',new Uint8Array([0]));
  await rejects(async()=>api.verifyPreparedDatabase(api.openZip(w),'',altered),'Banco alterado');
  const same=await api.compareWorldArchives(api.openZip(w),api.openZip(w));
  check(same.categories.database.same>0&&same.categories.database.changed===0&&same.metadata.fields.every(x=>!x.different),'Identical archive comparison');
  const difference=new Map();for(const [k,e] of api.openZip(w).entries)if(!k.endsWith('/'))difference.set(k,await e.read());
  difference.set('db/CURRENT',new TextEncoder().encode('MANIFEST-999999\\n'));
  const diff=await api.compareWorldArchives(api.openZip(w),api.openZip(api.zipStore(difference)));
  check(diff.categories.database.changed===1&&diff.examples.some(x=>x.path==='db/CURRENT'),'Comparison detects changed DB entry without rewriting');
  check(result.name==='Teste de transferência','UTF-8 world name');
  check(result.worldVersion==='1.21.80'&&result.ps4Version==='1.21.80','Versions read independently');
  check(result.prefix===expect.prefix&&result.saveId===expect.saveId,'Apollo path and save identity preserved');
  check(result.warnings.some(x=>x.includes('complementos')),'Add-on warning');
  const packed=api.packageSave(result),out=api.openZip(packed.bytes),original=api.openZip(w),donor=api.openZip(s);
  for(const name of expect.worldFiles){const actual=await out.entries.get(expect.prefix+name).read(),before=await original.entries.get(name).read();check(Buffer.from(actual).equals(Buffer.from(before)),'World bytes changed: '+name);}
  for(const name of ['param.sfo','keystone','icon0.png']){const path=expect.prefix+'sce_sys/'+name;check(Buffer.from(await out.entries.get(path).read()).equals(Buffer.from(await donor.entries.get(path).read())),'PS4 metadata changed: '+name);}
  check(out.entries.size===expect.worldFiles.length+3,'No stale donor database or report inside save');
  check(packed.report.encryption.includes('descriptografada'),'Report explicitly identifies unencrypted output');
  check((await api.inspect(await read('nested.mcworld'),s)).name===result.name,'Nested world ZIP');
  check((await api.inspect(await read('stored.mcworld'),s)).files.size===result.files.size,'Stored ZIP');
  await rejects(async()=>api.inspect(await read('newer.mcworld'),s),'mais recente');
  await rejects(async()=>api.inspect(w,await read('wrong-cusa.zip')),'CUSA00265');
  await rejects(async()=>api.inspect(w,await read('encrypted-style.zip')),'descriptografado');
  await rejects(async()=>api.inspect(await read('bad-path.zip'),s),'caminho inválido');
  await rejects(async()=>api.inspect(await read('bad-db.mcworld'),s),'LevelDB');
  await rejects(async()=>api.inspect(await read('missing-manifest.mcworld'),s),'manifesto');
  await rejects(async()=>api.inspect(await read('two-worlds.mcworld'),s),'único mundo');
  await rejects(async()=>api.inspect(await read('bad-crc.mcworld'),s),'integridade');
  check(api.crc32(new TextEncoder().encode('123456789'))===0xcbf43926,'Known CRC32 vector');
  check(api.limits.input===256*1048576&&api.limits.expanded===512*1048576,'New archive limits');
  {
    const files=new Map([['large.bin',new Uint8Array(70*1048576)]]);
    files.get('large.bin')[70*1048576-1]=42;
    const large=api.zipStore(files,true);
    check(large.size>64*1048576,'Blob archive exceeds former cap');
    const parsed=api.openZip(await large.arrayBuffer());
    const data=await parsed.entries.get('large.bin').read();
    check(data.length===70*1048576&&data[data.length-1]===42,'70 MiB entry round-trip and CRC');
  }
  check((await api.inspectMap(await read('explicit-dirs.mcworld'))).tables===1,'Valid deflated empty directory records accepted');
  const preflight=await api.inspectMap(w);
  check(preflight.worldVersion===result.worldVersion&&preflight.tables===1&&preflight.checked===expect.worldFiles.length,'Independent map preflight');
  await rejects(async()=>api.inspectMap(await read('bad-crc.mcworld')),'integridade');
  await rejects(async()=>api.inspectMap(await read('missing-manifest.mcworld')),'manifesto');
  await rejects(async()=>api.inspectMap(await read('two-worlds.mcworld')),'único mundo');
  const conflict=api.zipStore(new Map([['file',new Uint8Array(1)],['file/child',new Uint8Array(1)]]));
  await rejects(()=>api.openZip(conflict),'Conflito');
  const badFolder=api.zipStore(new Map([['folder/',new Uint8Array(1)]]));
  await rejects(()=>api.openZip(badFolder),'Diretório');
  const longPath='x'.repeat(181);
  const longFiles=new Map();for(const [k,e] of original.entries)longFiles.set(k,await e.read());longFiles.set(longPath,new Uint8Array(1));
  await rejects(()=>api.inspectMap(api.zipStore(longFiles)),'Caminho do mundo');
  const f=new Map();for(const [k,e] of original.entries)f.set(k,await e.read());
  // The baseline deliberately contains a malformed behavior pack. Keep it in a separate negative case; the independent shader fixture must not contain it.
  f.delete('behavior_packs/test/manifest.json');f.delete('world_behavior_packs.json');
  const id='95f774cf-4afa-73e7-a21a-72146307b1d2',module='900f3d8b-37b4-465f-8f56-941687e36c35',enc=new TextEncoder();
  const manifest={format_version:2,header:{name:'Synthetic legacy sky',uuid:id,version:[1,1,9]},modules:[{uuid:module,type:'resources',version:[1,1,9]}]};
  f.set('resource_packs/sky/manifest.json',enc.encode(JSON.stringify(manifest)));f.set('resource_packs/sky/shaders/glsl/sky.fragment',enc.encode('fixture'));f.set('resource_packs/sky/textures/environment/overworld_cubemap/cubemap_0.png',new Uint8Array(1));
  f.set('world_resource_packs.json',enc.encode(JSON.stringify([{pack_id:id,version:[1,1,9]}])));
  const sky=api.zipStore(f),audit=await api.inspectMap(sky);
  check(audit.addons.candidates.length===1&&audit.addons.packs.find(p=>p.id===id)?.missingCubemap.length===5,'Legacy sky and missing faces recognized');
  const fixed=await api.inspect(sky,s,()=>{},{isolateLegacySky:true}),normal=await api.inspect(sky,s);
  check(JSON.parse(new TextDecoder().decode(fixed.files.get('world_resource_packs.json'))).length===0,'Opt-in isolates active legacy shader');
  check(fixed.files.has('resource_packs/sky/manifest.json')&&fixed.addons.disabled.length===1,'Pack files retained');
  check(JSON.parse(new TextDecoder().decode(normal.files.get('world_resource_packs.json'))).length===1,'Default preserves active packs');
  const mixed=new Map(f);
  mixed.set('Behavior_Packs/script/scripts/main.js',enc.encode('embedded script fixture'));
  mixed.set('world_behavior_packs.json',enc.encode('damaged reference list'));
  mixed.set('world_resource_pack_history.json',enc.encode('fixture history'));
  mixed.set('skin_packs/test/skins.json',enc.encode('fixture skins'));
  const nestedMixed=api.zipStore(new Map([...mixed].map(([path,data])=>['world/'+path,data])));
  const stripped=await api.inspect(nestedMixed,s,()=>{},{removePacks:true,reuseCompression:true});
  const stripCopy=await api.prepareCopy(nestedMixed,{removePacks:true});
  const cleanZip=api.openZip(await stripCopy.bytes.arrayBuffer());
  const retained=[...mixed.keys()].filter(p=>p.startsWith('db/')||p==='level.dat');
  for(const path of retained){
    check(Buffer.from(stripped.files.get(path)).equals(Buffer.from(mixed.get(path))), 'Pack stripping preserves '+path+' in uploads');
    check(Buffer.from(await cleanZip.entries.get(path).read()).equals(Buffer.from(mixed.get(path))), 'Pack stripping preserves '+path+' in offline copies');
  }
  check(stripped.removedPackEntries===8&&stripCopy.removedPackEntries===8,'All embedded pack entries and reference/history files are counted');
  check(![...cleanZip.entries.keys(),...stripped.files.keys()].some(path=>/^(resource_packs|behavior_packs|skin_packs|world_(resource|behavior)_pack)/i.test(path)), 'No pack folders or references in sanitized output');
  check(api.openZip(nestedMixed).entries.has('world/Behavior_Packs/script/scripts/main.js'),'Original retains embedded scripts');
  await rejects(()=>api.inspect(nestedMixed,s),'está danificado');
  await rejects(()=>api.prepareCopy(nestedMixed,{removePacks:true,repairTextureCase:true}),'alterações individuais');
  check((await api.inspect(sky,s,()=>{},{removePacks:true,fromConsoleBackup:true})).files.has('resource_packs/sky/manifest.json'),'Console backup restore preserves packs even if removal is requested');
  f.set('world_behavior_packs.json',enc.encode(JSON.stringify([{pack_id:module,version:[1,0,0]}])));
  check((await api.inspectMap(api.zipStore(f))).addons.candidates.length===0,'Unknown active behavior dependency blocks isolation');
  f.delete('world_behavior_packs.json');
  const png=new Uint8Array(33),pv=new DataView(png.buffer);pv.setUint32(0,0x89504e47);pv.setUint32(4,0x0d0a1a0a);pv.setUint32(8,13);pv.setUint32(12,0x49484452);pv.setUint32(16,1024);pv.setUint32(20,8192);
  f.set('resource_packs/sky/textures/markers/chunk.png',png);
  const raw=f.get('level.dat'),key=enc.encode('serverChunkTickRange'),nbt=new Uint8Array(raw.length+3+key.length+4),dv=new DataView(nbt.buffer);
  nbt.set(raw.subarray(0,-1));let pos=raw.length-1;nbt[pos++]=3;dv.setUint16(pos,key.length,true);pos+=2;nbt.set(key,pos);pos+=key.length;dv.setInt32(pos,8,true);dv.setUint32(4,nbt.length-8,true);f.set('level.dat',nbt);
  const perf=api.zipStore(f),diag=await api.inspectMap(perf);
  check(diag.performance.activeRGBABytes===32*1048576&&diag.performance.heavyCandidates.includes(id),'Large PNG header and RGBA estimate');
  const balanced=await api.inspect(perf,s,()=>{},{performanceProfile:'balanced'}),fast=await api.inspect(perf,s,()=>{},{performanceProfile:'performance'}),untouched=await api.inspect(perf,s);
  check(api.levelMeta(balanced.files.get('level.dat')).meta.serverChunkTickRange===6,'Balanced simulation cap');
  check(api.levelMeta(fast.files.get('level.dat')).meta.serverChunkTickRange===4,'Performance simulation cap');
  check(api.levelMeta(untouched.files.get('level.dat')).meta.serverChunkTickRange===8,'Default preserves NBT');
  check(Buffer.from(fast.files.get('db/000002.ldb')).equals(Buffer.from(f.get('db/000002.ldb'))),'Performance profile never edits database');
  check(fast.files.has('resource_packs/sky/textures/markers/chunk.png'),'Heavy texture remains embedded');
  const simOnly=await api.inspect(perf,s,()=>{},{performanceProfile:'simulation-only'});
  check(api.levelMeta(simOnly.files.get('level.dat')).meta.serverChunkTickRange===4&&simOnly.addons.disabled.length===0,'Simulation-only preserves active packs');
  check(Buffer.from(simOnly.files.get('db/000002.ldb')).equals(Buffer.from(f.get('db/000002.ldb'))),'Simulation-only preserves database');
  for(const [selection,detected,model,cap,fps] of [['auto','unknown','unknown',4,'balanced'],['auto','standard','standard',4,'balanced'],['auto','pro','pro',6,'quality'],['fat','pro','fat',4,'balanced'],['slim','unknown','slim',4,'balanced'],['pro','standard','pro',6,'quality']]){
    const p=api.hardwareProfile(selection,detected);
    check(p.model===model&&p.simulationCap===cap&&p.fps===fps,'Hardware profile '+selection+'/'+detected);
    const prepared=await api.inspect(perf,s,()=>{},{performanceProfile:p.simulation});
    check(api.levelMeta(prepared.files.get('level.dat')).meta.serverChunkTickRange===cap&&prepared.addons.disabled.length===0,'Hardware tuning preserves packs');
    const large=await api.prepareLargeMap(await api.openMapFile(new Blob([perf])),{performanceProfile:p.simulation});
    const z=await api.openMapFile(large.bytes);
    check(api.levelMeta(await z.entries.get('level.dat').read()).meta.serverChunkTickRange===cap,'Hardware tuning streaming parity');
    check((await api.auditPacks(z,'')).packs.some(p=>p.enabled),'Active packs preserved by hardware tuning');
  }
  const streamSource=await api.openMapFile(new Blob([perf]));
  const overview=await api.performanceOverview(streamSource);
  check(overview.simulationDistance===8&&overview.database.tables===1,'Bounded performance overview');
  const streamOriginal=await api.prepareLargeMap(streamSource,{performanceProfile:'original'});
  const streamSim=await api.prepareLargeMap(streamSource,{performanceProfile:'simulation-only'});
  const preserved=await api.compareWorldArchives(streamSource,await api.openMapFile(streamOriginal.bytes));
  check(Object.values(preserved.categories).every(x=>!x.changed&&!x.onlySource&&!x.onlyReference),'Lossless path preserves every world entry');
  const simArchive=await api.openMapFile(streamSim.bytes);
  check(api.levelMeta(await simArchive.entries.get('level.dat').read()).meta.serverChunkTickRange===4,'Streaming simulation cap');
  const changed=await api.compareWorldArchives(streamSource,simArchive);
  check(changed.categories.other.changed===1&&!changed.categories.database.changed&&!changed.categories.packs.changed,'Streaming simulation touches metadata only');
  check(api.levelMeta(await streamSource.entries.get('level.dat').read()).meta.serverChunkTickRange===8,'Streaming does not modify original');
  await rejects(()=>api.prepareLargeMap(streamSource,{performanceProfile:'performance'}),'Mapas grandes');
  const simCopy=await api.prepareCopy(perf,{performanceProfile:'simulation-only'});
  check(simCopy.optimization.disabled.length===0&&api.levelMeta(await api.openZip(await simCopy.bytes.arrayBuffer()).entries.get('level.dat').read()).meta.serverChunkTickRange===4,'Offline simulation-only copy preserves packs');
  const restored=await api.inspect(perf,s,()=>{},{performanceProfile:'performance',fromConsoleBackup:true,isolateLegacySky:true});
  check(api.levelMeta(restored.files.get('level.dat')).meta.serverChunkTickRange===8&&restored.addons.disabled.length===0,'Backup restoration ignores performance settings');
  const renamed=await api.prepareCopy(perf,{edits:{name:'Novo mundo 🌎'}});const rz=api.openZip(await renamed.bytes.arrayBuffer());
  check(api.levelMeta(await rz.entries.get('level.dat').read()).meta.LevelName==='Novo mundo 🌎','Editor writes UTF-8 NBT string');
  check(Buffer.from(await rz.entries.get('db/000002.ldb').read()).equals(Buffer.from(f.get('db/000002.ldb'))),'Editor preserves LevelDB');
  const addId='a6f36e80-3d5b-40ad-afbc-e780645ad737',modId='c99d76cf-a918-4d81-888a-427feae210e5';
  const addon=api.zipStore(new Map([['manifest.json',enc.encode(JSON.stringify({format_version:2,header:{name:'Extra',uuid:addId,version:[1,0,0]},modules:[{type:'resources',uuid:modId,version:[1,0,0]}]}))],['textures/new.png',png]]));
  const merged=await api.prepareCopy(perf,{addons:[addon]});const mz=api.openZip(await merged.bytes.arrayBuffer());
  check(mz.entries.has('resource_packs/bx-'+addId+'/textures/new.png'),'Standalone pack installed in new copy');
  check(JSON.parse(new TextDecoder().decode(await mz.entries.get('world_resource_packs.json').read())).some(r=>r.pack_id===addId),'New pack activated');
  const nestedAddon=api.zipStore(new Map([['nested.mcpack',addon]]));
  check((await api.prepareCopy(perf,{addons:[nestedAddon]})).addons.length===1,'Nested mcaddon supported');
  await rejects(()=>api.prepareCopy(perf,{addons:[addon,addon]}),'UUID');
  await rejects(()=>api.prepareCopy(perf,{edits:{difficulty:9}}),'Valor inválido');
  const old=new Map(f);old.set('level.dat_old',old.get('level.dat'));old.set('level.dat',new Uint8Array(12));
  const bad=api.zipStore(old);await rejects(()=>api.prepareCopy(bad),'level.dat');
  check((await api.prepareCopy(bad,{recoverMetadata:true})).recovery,'Explicit valid metadata recovery');
  check(api.crc32c(new TextEncoder().encode('123456789'))===0xe3069283,'CRC32C reference vector');
  const table=new Uint8Array(60),td=new DataView(table.buffer);
  for(const at of [0,6]){table[at]=42;table[at+1]=0;const crc=api.crc32c(table.subarray(at,at+2));td.setUint32(at+2,(((crc>>>15)|(crc<<17))+0xa282ead8)>>>0,true);}
  table.set([0,1,6,1],12);table.set([0x57,0xfb,0x80,0x8b,0x24,0x75,0x47,0xdb],52);
  check(api.checkTable(table).ok,'Valid synthetic table footer and both block checksums');
  table[0]^=1;check(!api.checkTable(table).ok,'Corrupt index block detected');
  const pngTest=new Uint8Array(45);pngTest.set(png);new DataView(pngTest.buffer).setUint32(37,0x49454e44);
  const plan=api.textureResizePlan(pngTest,2);
  check(plan.width===512&&plan.height===4096&&plan.after===8*1048576,'Texture dimensions and memory estimate');
  await rejects(()=>api.textureResizePlan(pngTest,3),'incompatíveis');
  check(diag.performance.isolation.some(p=>p.id===id&&p.legacySky&&p.heavy),'Independently isolatable shader listed');
  const isolate=await api.prepareCopy(perf,{isolatePack:id}),iz=api.openZip(await isolate.bytes.arrayBuffer());
  check(isolate.isolated.id===id&&JSON.parse(new TextDecoder().decode(await iz.entries.get('world_resource_packs.json').read())).length===0,'Individual opt-in removes one active reference');
  check(Buffer.from(await iz.entries.get('db/000002.ldb').read()).equals(Buffer.from(f.get('db/000002.ldb'))),'Isolation preserves database');
  check(iz.entries.has('resource_packs/sky/textures/markers/chunk.png'),'Isolated pack files preserved');
  const missing=new Map(f);missing.set('world_resource_packs.json',enc.encode(JSON.stringify([{pack_id:id,version:[1,1,9]},{pack_id:addId,version:[1,0,0]}])));
  const missingZip=api.zipStore(missing);check((await api.inspectMap(missingZip)).performance.isolation.length===0,'Unknown active resource blocks isolation');
  await rejects(()=>api.prepareCopy(missingZip,{isolatePack:id}),'não elegível');
  const ruleMap=new Map(f),rr=ruleMap.get('level.dat'),rk=enc.encode('keepinventory'),rb=new Uint8Array(rr.length+3+rk.length+1),rv=new DataView(rb.buffer);
  rb.set(rr.subarray(0,-1));let rp=rr.length-1;rb[rp++]=1;rv.setUint16(rp,rk.length,true);rp+=2;rb.set(rk,rp);rp+=rk.length;rb[rp++]=0;rv.setUint32(4,rb.length-8,true);ruleMap.set('level.dat',rb);
  const rules=await api.prepareCopy(api.zipStore(ruleMap),{edits:{rules:{keepinventory:'1'}},performanceProfile:'performance'}),rz2=api.openZip(await rules.bytes.arrayBuffer());
  check(api.levelMeta(await rz2.entries.get('level.dat').read()).meta.keepinventory===1,'Existing boolean gamerule edited');
  check(api.levelMeta(await rz2.entries.get('level.dat').read()).meta.serverChunkTickRange===4&&rules.optimization.disabled.length===1,'Offline performance profile applies');
  await rejects(()=>api.prepareCopy(api.zipStore(ruleMap),{edits:{rules:{showcoordinates:1}}}),'Regra não reconhecida');
  const dormant=new Map(f);dormant.set('resource_packs/new/manifest.json',enc.encode(JSON.stringify({format_version:2,header:{name:'Dormant',uuid:addId,version:[1,0,0]},modules:[{type:'resources',uuid:modId,version:[1,0,0]}]})));
  const dormantZip=api.zipStore(dormant),activate=await api.prepareCopy(dormantZip,{enablePack:addId});
  check(activate.activated.id===addId,'Independent inactive pack can be activated in copy');
  const az=api.openZip(await activate.bytes.arrayBuffer());check(JSON.parse(new TextDecoder().decode(await az.entries.get('world_resource_packs.json').read())).length===2,'Activation preserves active stack');
  await rejects(()=>api.prepareCopy(dormantZip,{enablePack:id}),'não elegível');
  dormant.set('resource_packs/sky/textures/item_texture.json',enc.encode(JSON.stringify({texture_data:{missing:{textures:'textures/items/not_embedded'}}})));
  check((await api.inspectMap(api.zipStore(dormant))).addons.textureReferences.unresolvedCount===1,'Texture registry reports unresolved embedded path without claiming missing vanilla');
  check(api.worldSearch([{name:'Mundo São Paulo',id:'x'},{name:'Outro',id:'y'}],'sao').length===1,'Accent-insensitive world filtering');
  const rrAudit=await api.auditPacks(api.openZip(await activate.bytes.arrayBuffer()),'');
  const rrResult=api.reorderResource(rrAudit,addId,'up');check(rrResult[0].pack_id===addId,'Move independent pack ahead of independent neighbor');
  await rejects(()=>api.reorderResource(rrAudit,id,'up'),'limite');
  const recovery=await api.inspectRecovery(perf);check(recovery.count>0&&recovery.results.some(r=>r.file==='level.dat'&&r.status==='valid-metadata'),'Recovery report inspects metadata without editing database');
  const originalCompressed=api.openZip(w),comp=new Map(),reuse=new Map();
  for(const [name,e] of originalCompressed.entries){if(name.endsWith('/'))continue;const data=await e.read();comp.set(name,data);reuse.set(name,{entry:e,data});}
  const compressed=api.openZip(await api.zipStore(comp,true,reuse).arrayBuffer());
  for(const [name,data] of comp)check(Buffer.from(await compressed.entries.get(name).read()).equals(Buffer.from(data)),'Reused compressed entry round-trip '+name);
  const missingMeta=new Map(f);missingMeta.set('level.dat_old',missingMeta.get('level.dat'));missingMeta.delete('level.dat');
  const missingMetaZip=api.zipStore(missingMeta);
  check((await api.inspectRecovery(missingMetaZip)).results.some(x=>x.file==='level.dat'&&x.status==='invalid'),'Missing primary metadata diagnosed');
  const rescued=await api.prepareCopy(missingMetaZip,{recoverMetadata:true});check(rescued.recovery,'Missing primary recovered from valid old metadata');
  const doubleTexture=new Map(f);doubleTexture.set('resource_packs/sky/textures/markers/copy.png',png);
  const deep=await api.advancedAudit(api.zipStore(doubleTexture));check(deep.count.duplicates===1&&deep.duplicates.length===1,'Exact duplicate embedded texture detected without deleting it');
  // Independently construct a little-endian compound and an immutable LevelDB table.
  const le=(n,sz=4)=>{const b=Buffer.alloc(sz);if(sz===2)b.writeUInt16LE(n);else b.writeUInt32LE(n);return b;};
  const str=t=>Buffer.concat([le(Buffer.byteLength(t),2),Buffer.from(t)]);
  const num=(name,n)=>Buffer.concat([Buffer.from([3]),str(name),le(n)]);
  const record=Buffer.concat([Buffer.from([10,0,0]),num('PlayerLevel',7),Buffer.from([0])]);
  check(api.playerSummary(new Uint8Array(record)).level===7,'Raw player NBT level recognized');
  const edit=api.editPlayerRecord(new Uint8Array(record),{level:42});check(api.playerSummary(edit).level===42&&api.playerSummary(new Uint8Array(record)).level===7,'Edited NBT is independent from source');
  await rejects(()=>api.editPlayerRecord(new Uint8Array(record),{position:[1,2,3]}),'Posição');
  const vv=n=>{const a=[];do{let x=n%128;n=Math.floor(n/128);a.push(x|(n?128:0));}while(n);return Buffer.from(a);};
  const block=(key,val)=>Buffer.concat([Buffer.from([0]),vv(key.length),vv(val.length),key,val,le(0),le(1)]);
  const wrap=b=>{const typed=Buffer.concat([b,Buffer.from([0])]),c=api.crc32c(new Uint8Array(typed));return Buffer.concat([typed,le((((c>>>15)|(c<<17))+0xa282ead8)>>>0)]);};
  const ik=Buffer.concat([Buffer.from('~local_player'),le(257),le(0)]),dataBlock=block(ik,record),dataWrap=wrap(dataBlock),meta=Buffer.concat([le(0),le(1)]),metaWrap=wrap(meta);
  const index=block(ik,Buffer.concat([vv(0),vv(dataBlock.length)])),indexWrap=wrap(index),footer=Buffer.alloc(48);
  Buffer.concat([vv(dataWrap.length),vv(meta.length),vv(dataWrap.length+metaWrap.length),vv(index.length)]).copy(footer);Buffer.from('57fb808b247547db','hex').copy(footer,40);
  const tab=Buffer.concat([dataWrap,metaWrap,indexWrap,footer]),testMap=new Map(f);testMap.set('db/999999.ldb',new Uint8Array(tab));
  const scan=await api.inspectLevelRecords(api.zipStore(testMap));check(scan.players.some(x=>x.id==='~local_player'&&x.summary.level===7),'SST data block yields candidate player record');
  const g=api.chunkGrid([{dim:0,x:3,z:4},{dim:1,x:8,z:9}],0);check(g.count===1&&g.grid.split('\n')[12][12]==='#','2D coverage grid filters dimension');
  const corrupt=Buffer.from(tab);corrupt[5]^=1;const wrong=[];try{for await(const v of api.tableRecords(new Uint8Array(corrupt),{bytes:1048576,blocks:10}))wrong.push(v);}catch(e){check(e.message.includes('CRC32C'),'Corrupt block refused');}
  check(wrong.length===0,'Corrupt table did not return player');
  {
    const tagByte=(name,n)=>Buffer.concat([Buffer.from([1]),str(name),Buffer.from([n])]);
    const tagString=(name,v)=>Buffer.concat([Buffer.from([8]),str(name),str(v)]);
    const item=(slot,name)=>Buffer.concat([tagByte('Slot',slot),tagByte('Count',1),tagString('Name',name),Buffer.from([0])]);
    const inv=Buffer.concat([Buffer.from([10,0,0,9]),str('Inventory'),Buffer.from([10]),le(2),item(0,'minecraft:stone'),item(1,'minecraft:dirt'),Buffer.from([0])]);
    const src=new Uint8Array(inv);
    const move=api.playerSummary(api.editPlayerRecord(src,{item:{list:'Inventory',index:0,action:'move',destination:1}}));
    check(move.items.Inventory[0].slot===1&&move.items.Inventory[1].slot===0,'Inventory slot exchange');
    const clone=api.playerSummary(api.editPlayerRecord(src,{item:{list:'Inventory',index:0,action:'clone',destination:3}}));
    check(clone.items.Inventory.length===3&&clone.items.Inventory[2].slot===3&&clone.items.Inventory[2].name==='minecraft:stone','Clone simple item into free slot');
    const remove=api.playerSummary(api.editPlayerRecord(src,{item:{list:'Inventory',index:1,action:'remove'}}));
    check(remove.items.Inventory.length===1&&api.playerSummary(src).items.Inventory.length===2,'Remove only in copy');
    await rejects(()=>api.editPlayerRecord(src,{item:{list:'Inventory',index:0,action:'clone',destination:1}}),'slot ausente');
    check(api.itemCatalog('diamond').some(i=>i.id==='minecraft:diamond'),'Catalogue search');
    const inserted=api.editPlayerRecord(src,{insert:{list:'Inventory',items:[{id:'minecraft:diamond',count:32}],destination:2}});
    const ni=api.playerSummary(inserted).items.Inventory;
    check(ni.length===3&&ni[2].slot===2&&ni[2].name==='minecraft:diamond'&&ni[2].count===32,'Insert a new item into absent slot');
    check(api.playerSummary(src).items.Inventory.length===2,'Insertion preserves source');
    await rejects(()=>api.insertPlainItems(src,'Inventory',[{id:'minecraft:ender_pearl',count:64}],2),'não autorizado');
    await rejects(()=>api.insertPlainItems(src,'Inventory',[{id:'minecraft:diamond',count:1}],1),'livre');
    const donor=api.plainInventory(inserted,'Inventory');check(donor.items.length===1&&donor.items[0].id==='minecraft:diamond'&&donor.skipped===2,'Donor skips unrecognized items without deleting them');
    const transfer=api.insertPlainItems(src,'Inventory',donor.items);check(api.playerSummary(transfer).items.Inventory[2].name==='minecraft:diamond','Transfer recognized donor item without overwriting recipient');
    const empty=new Uint8Array(Buffer.concat([Buffer.from([10,0,0,9]),str('EnderChestInventory'),Buffer.from([0]),le(0),Buffer.from([0])]));
    check(api.playerSummary(api.insertPlainItems(empty,'EnderChestInventory',[{id:'minecraft:apple',count:1}])).items.EnderChestInventory[0].slot===0,'Insert into empty TAG_End list');
  }
  {
  const dbMap=new Map(f);for(const key of [...dbMap.keys()])if(key.startsWith('db/'))dbMap.delete(key);
  const manifest=Buffer.concat([vv(1),vv(26),Buffer.from('leveldb.BytewiseComparator'),vv(2),vv(10),vv(3),vv(100),vv(4),vv(1),vv(7),vv(0),vv(9),vv(tab.length),vv(ik.length),ik,vv(ik.length),ik]);
  dbMap.set('db/CURRENT',enc.encode('MANIFEST-000001\n'));dbMap.set('db/MANIFEST-000001',api.appendJournal(new Uint8Array(0),new Uint8Array(manifest)));dbMap.set('db/000009.ldb',new Uint8Array(tab));
  const record2=api.editPlayerRecord(new Uint8Array(record),{level:12}),batch=api.oneBatch(enc.encode('~local_player'),record2,2);
  dbMap.set('db/000010.log',api.appendJournal(new Uint8Array(0),batch));
  const source=api.zipStore(dbMap),current=await api.scanCurrent(source);check(current.players[0].summary.level===12&&current.players[0].sequence===2,'WAL supersedes active SST');
  const editedWorld=await api.writePlayerCopy(source,'~local_player',2,{level:45});const reread=await api.scanCurrent(await editedWorld.bytes.arrayBuffer());
  check(reread.players[0].summary.level===45&&reread.players[0].sequence===3,'World writeback via WAL copy and re-read');
  check((await api.scanCurrent(source)).players[0].summary.level===12,'Original map unchanged');
  const identical=await api.compareLogicalDatabases(source,source);
  check(identical.equivalent&&identical.sourceKeys>0,'Logical DB equivalence includes live keys');
  const changedLogical=await api.compareLogicalDatabases(source,await editedWorld.bytes.arrayBuffer());
  check(!changedLogical.equivalent&&changedLogical.changed===1&&!changedLogical.added&&!changedLogical.missing,'Logical DB comparison detects changed value');
  await rejects(()=>api.writePlayerCopy(source,'~local_player',1,{level:50}),'Registro atual');
  const broken=new Map(dbMap);broken.delete('db/000009.ldb');await rejects(()=>api.scanCurrent(api.zipStore(broken)),'Tabela ativa ausente');
  const long=new Uint8Array(70000);long.fill(42);const journal=api.appendJournal(new Uint8Array(0),long);const reconstructed=[...api.journalRecords(journal)];check(reconstructed.length===1&&reconstructed[0].length===long.length&&reconstructed[0].every(x=>x===42),'Fragmented WAL round trip');
  }
  {
    const prof=await api.prepareCopy(perf,{performanceProfile:'fat'}),pv=api.openZip(await prof.bytes.arrayBuffer());
    check(api.levelMeta(await pv.entries.get('level.dat').read()).meta.serverChunkTickRange===4,'Fat profile selects conservative simulation cap');
    const rg=api.regionSummary([{dim:0,x:-1,z:0},{dim:0,x:0,z:0}],[{summary:{position:[-1,64,0],dimension:0}}]);
    check(rg.regions.length===2&&rg.regions[0].regionX===-1&&rg.regions[0].actors===1,'Negative coordinates assigned to correct region');
    const dense=api.regionSummary([{dim:0,x:-1,z:0},{dim:0,x:-1,z:0}],[{summary:{position:[-1,64,0],dimension:0,name:'minecraft:cow'}},{summary:{position:[-2,65,1],dimension:0,name:'minecraft:cow'}},{summary:{position:[-2,65,1],dimension:1,name:'minecraft:pig'}},{summary:{position:null}}]);
    check(dense.uniqueChunks===1&&dense.unlocatedActors===1&&dense.hotspots[0].actors===2&&dense.hotspots[0].blockX===-16&&dense.hotspots[0].types[0].count===2&&dense.hotspots[1].dimension===1,'Hotspots separate dimensions, deduplicate chunks and preserve negative coordinates');
    check(api.comparePerformance({simulationDistance:8},{simulationDistance:4}).simulationDistance.after===4,'Performance comparison reports values');
    check(api.itemCatalog('glow_ink_sac').length===1,'Expanded catalogue searchable');
    const tagFloat=(n,v)=>{const b=Buffer.alloc(4);b.writeFloatLE(v);return Buffer.concat([Buffer.from([5]),str(n),b]);};
    const attr=(name)=>Buffer.concat([Buffer.from([8]),str('Name'),str(name),tagFloat('Current',10),tagFloat('Max',20),Buffer.from([0])]);
    const player=new Uint8Array(Buffer.concat([Buffer.from([10,0,0,9]),str('Attributes'),Buffer.from([10]),le(2),attr('minecraft:health'),attr('minecraft:player.hunger'),Buffer.from([0])]));
    const changed=api.playerSummary(api.editPlayerRecord(player,{health:18,hunger:19}));check(changed.health===18&&changed.hunger===19,'Recognized health and hunger fields changed');
    await rejects(()=>api.editPlayerRecord(player,{health:21}),'valor inválido');
  }
  {
    const original=api.openZip(w),repacked=await api.repackCopy(original,'');
    const rz=api.openZip(await repacked.arrayBuffer());
    for(const [p,e] of original.entries)if(!p.endsWith('/'))check(Buffer.from(await e.read()).equals(Buffer.from(await rz.entries.get(p).read())),'Sequential repack preserves '+p);
    const delta=await api.differentialBackup(w,w);check(delta.changed===0&&delta.deleted===0,'Identical maps yield empty differential backup');
    const reconstructed=await api.restoreDifferential(w,await delta.bytes.arrayBuffer());check((await api.inspectMap(await reconstructed.arrayBuffer())).name===(await api.inspectMap(w)).name,'Restore exact base');
    const d=await delta.bytes.arrayBuffer();await rejects(()=>api.restoreDifferential(perf,d),'Backup não corresponde');
  }
  {
    // Sparse virtual ZIP: a >1 GiB pack surrounded by actual ZIP headers.
    const source=new Map(result.files);
    for(const path of source.keys())if(path.startsWith('sce_sys/'))source.delete(path);
    const pack='resource_packs/huge/texture.bin';
    source.set(pack,new Uint8Array(1));
    const zip=Buffer.from(api.zipStore(source)),end=zip.length-22,cd=zip.readUInt32LE(end+16);
    const prefix=zip.subarray(0,cd),tail=zip.subarray(cd);
    const hole=1152*1048576,packLength=hole+1;
    let central=0;
    while(central<tail.length-22){
      const length=tail.readUInt16LE(central+28);
      if(tail.subarray(central+46,central+46+length).toString()===pack){
        const local=tail.readUInt32LE(central+42);
        prefix.writeUInt32LE(packLength,local+18);prefix.writeUInt32LE(packLength,local+22);
        tail.writeUInt32LE(packLength,central+20);tail.writeUInt32LE(packLength,central+24);
        break;
      }
      central+=46+length;
    }
    tail.writeUInt32LE(cd+hole,tail.length-6);
    const virtual={
      size:zip.length+hole,
      slice(start,stop){
        if(stop<=cd)return new Blob([prefix.subarray(start,stop)]);
        if(start>=cd+hole)return new Blob([tail.subarray(start-cd-hole,stop-cd-hole)]);
        if(stop-start>8*1048576)return {size:stop-start,arrayBuffer(){throw Error('Large payload read');}};
        const data=Buffer.alloc(stop-start);
        if(start<cd)prefix.copy(data,0,start,cd);
        if(stop>cd+hole)tail.copy(data,cd+hole-start,0,stop-cd-hole);
        return new Blob([data]);
      }
    };
    const index=await api.openMapFile(virtual);
    check(index.entries.get(pack).size===packLength,'Index accepts over 1 GiB without reading the payload');
    await rejects(()=>api.prepareLargeMap(index,{},s),'944 MiB');
    const converted=await api.prepareLargeMap(index,{removePacks:true},s);
    const copy=api.openZip(await converted.bytes.arrayBuffer());
    check(!copy.entries.has(pack)&&copy.entries.has('db/CURRENT'),'Oversized input fits after removing its embedded pack');
    check(Buffer.from(await copy.entries.get('level.dat').read()).equals(Buffer.from(source.get('level.dat'))),'Large map path preserves level.dat bytes');
    await rejects(()=>api.openMapFile({...virtual,size:api.limits.largeInput+1}),'1536 MiB');
  }
  {
    const clean=await api.prepareLargeMap(await api.openMapFile(new Blob([w])),{removePacks:true});
    const source=await api.openMapFile(clean.bytes);
    for(const [profile,cap,count] of [['quality',36,1],['balanced',24,2],['extreme',12,2]]){
      const pack=await api.openMapFile(api.createFPSPack(profile));
      const metadata=JSON.parse(new TextDecoder().decode(await pack.entries.get('manifest.json').read()));
      check(metadata.modules[0].type==='resources'&&pack.entries.size===count+1,'FPS pack has only resource definitions');
      const particle=JSON.parse(new TextDecoder().decode(await pack.entries.get('particles/basic_smoke.json').read()));
      check(particle.particle_effect.components['minecraft:emitter_rate_manual'].max_particles===cap,'FPS profile cap');
      const output=await api.prepareFPSWorld(source,profile),after=await api.openMapFile(output.bytes);
      const comparison=await api.compareWorldArchives(source,after);
      check(output.effects===count&&comparison.categories.database.changed===0&&comparison.categories.database.onlySource===0&&comparison.categories.database.onlyReference===0,'FPS pack preserves database');
      check((await api.auditPacks(after,'')).packs.some(p=>p.id===output.packId&&p.enabled),'FPS pack activated');
      await rejects(()=>api.prepareFPSWorld(after,profile),'já está presente');
    }
    await rejects(()=>api.prepareFPSWorld(source,'invalid'),'Perfil FPS inválido');
  }
  await fs.writeFile(folder+'/generated-test.zip',packed.bytes);
  return {checks,status:'passed',scope:'Synthetic ZIP, NBT and SFO fixtures; not a console test'};
}
if(typeof module!=='undefined' && require.main===module){
  const fs=require('node:fs/promises'),vm=require('node:vm'),path=require('node:path');
  (async()=>{const context=vm.createContext({TextEncoder,TextDecoder,Uint8Array,Uint32Array,DataView,ArrayBuffer,Blob,DecompressionStream});vm.runInContext(await fs.readFile(path.join(__dirname,'../web/core.js'),'utf8')+'\nglobalThis.api=Bridge;',context);console.log(await runBridgeTests(context.api,fs,path.join(__dirname,'test-data')));})().catch(e=>{console.error(e);process.exitCode=1;});
}
