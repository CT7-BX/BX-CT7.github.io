// Run after python3 test-fixtures.py, using Node 20+.
// Fixtures validate packaging and rejection paths, not Minecraft chunk validity.
async function runBridgeTests(api, fs, folder) {
  const read=async n=>new Uint8Array(await fs.readFile(folder+'/'+n));
  let checks=0;
  const check=(v,m)=>{if(!v)throw new Error(m);checks++;};
  const rejects=async (fn,word)=>{try{await fn();}catch(e){check(e.message.includes(word),'Expected '+word+', got '+e.message);return;}throw new Error('Expected rejection: '+word);};
  const w=await read('world.mcworld'),s=await read('save.zip'),expect=JSON.parse(await fs.readFile(folder+'/expected.json','utf8'));
  const result=await api.inspect(w,s);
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
  const renamed=await api.renameWorld(w,'Cópia do mundo 🧱');
  const edited=api.openZip(await renamed.arrayBuffer());
  check(api.levelMeta(await edited.entries.get('level.dat').read()).meta.LevelName==='Cópia do mundo 🧱','Rename round-trips UTF-8 NBT');
  check(await new Blob([await edited.entries.get('levelname.txt').read()]).text()==='Cópia do mundo 🧱','Name file matches NBT');
  for(const name of expect.worldFiles.filter(n=>n!=='level.dat'&&n!=='levelname.txt')){
    check(Buffer.from(await edited.entries.get(name).read()).equals(Buffer.from(await original.entries.get(name).read())),'Rename preserves '+name);
  }
  check((await api.inspect(w,s)).name===result.name,'Rename preserves the original and its normal import');
  await rejects(()=>api.renameWorld(w,'a\nb'),'caracteres de controle');
  await rejects(()=>api.renameWorld(w,'é'.repeat(65)),'128 bytes');
  await rejects(async()=>api.renameWorld(await read('bad-db.mcworld'),'Cópia'),'LevelDB');
  const resourceId='77777777-7777-4777-8777-777777777777';
  const behaviorId='88888888-8888-4888-8888-888888888888';
  const moduleId='99999999-9999-4999-8999-999999999999';
  const makePack=(uuid,type,dependencies=[])=>api.zipStore(new Map([
    ['wrapper/manifest.json',new TextEncoder().encode(JSON.stringify({
      format_version:2,header:{uuid,version:[1,0,0],name:type},
      modules:[{uuid:moduleId,version:[1,0,0],type}],dependencies
    }))]
  ]));
  const rp=makePack(resourceId,'resources');
  const bp=makePack(behaviorId,'data',[{uuid:resourceId,version:[1,0,0]}]);
  check((await api.inspectAddon(rp,'test.MCPACK')).packs[0].kind==='resource','Standalone wrapped resource pack');
  check((await api.inspectAddon(bp,'test.mcpack')).issues.some(x=>x.includes('dependência ausente')),'Missing pack dependency is diagnosed');
  const bundle=api.zipStore(new Map([['RP.mcpack',rp],['BP.mcpack',bp]]));
  const addon=await api.inspectAddon(bundle,'test.mcaddon');
  check(addon.packs.length===2&&addon.issues.length===0,'Versioned dependency resolves across bundle members');
  const duplicate=api.zipStore(new Map([['a.mcpack',rp],['b.mcpack',rp]]));
  check((await api.inspectAddon(duplicate,'test.mcaddon')).issues.some(x=>x.includes('UUID repetido')),'Duplicate pack IDs are diagnosed');
  await rejects(()=>api.inspectAddon(rp,'test.mcaddon'),'arquivos .mcpack');
  const sourceFiles=new Map();
  for(const [path,entry] of original.entries)sourceFiles.set(path,await entry.read());
  const restoredLevel=sourceFiles.get('level.dat');
  const fields=[['Difficulty',3,1],['GameType',3,0],['SpawnX',3,20],['dodaylightcycle',1,1]];
  const add=new Map(fields.map(([key,type,value])=>{
    const bytes=new TextEncoder().encode(key), tag=new Uint8Array(3+bytes.length+(type===3?4:1)), data=new DataView(tag.buffer);
    tag[0]=type;data.setUint16(1,bytes.length,true);tag.set(bytes,3);
    if(type===3)data.setInt32(3+bytes.length,value,true);else data.setInt8(3+bytes.length,value);
    return [key,tag];
  }));
  const editableLevel=new Uint8Array(restoredLevel.length+[...add.values()].reduce((sum,tag)=>sum+tag.length,0));
  editableLevel.set(restoredLevel.subarray(0,-1));
  let tagAt=restoredLevel.length-1;
  for(const tag of add.values()){editableLevel.set(tag,tagAt);tagAt+=tag.length;}
  new DataView(editableLevel.buffer).setUint32(4,editableLevel.length-8,true);
  sourceFiles.set('level.dat',editableLevel);
  // Remove this fixture's external pack references to test adding a resolved bundle.
  sourceFiles.delete('world_resource_packs.json');
  sourceFiles.delete('world_behavior_packs.json');
  for(const path of sourceFiles.keys())if(/^(behavior|resource)_packs\//.test(path))sourceFiles.delete(path);
  const editSource=api.zipStore(sourceFiles);
  const editedWorld=await api.prepareWorldCopy(editSource,{
    name:'Outro nome',edits:{Difficulty:3,GameType:1,SpawnX:-90,dodaylightcycle:0},
    addon:{name:'set.mcaddon',bytes:bundle}
  });
  check(editedWorld.changes.Difficulty.before===1&&editedWorld.changes.SpawnX.after===-90,'Editing exposes previous and new values');
  const editedBytes=await editedWorld.output.arrayBuffer(),newArchive=api.openZip(editedBytes);
  const newMeta=api.levelMeta(await newArchive.entries.get('level.dat').read()).meta;
  check(newMeta.GameType===1&&newMeta.dodaylightcycle===0&&newMeta.LevelName==='Outro nome','String, byte and integer NBT edits verify together');
  check(editedWorld.activePacks.length===2&&newArchive.entries.has('resource_packs/bx-'+resourceId+'/manifest.json'),'Bundled packs are embedded and activated');
  await rejects(()=>api.prepareWorldCopy(editedBytes,{disable:[resourceId]}),'Dependência ativa');
  const deactivated=await api.prepareWorldCopy(editedBytes,{disable:[behaviorId,resourceId]});
  check(deactivated.activePacks.length===0,'Disabling the whole dependency group preserves a consistent world');
  const inactiveBytes=await deactivated.output.arrayBuffer();
  check(api.openZip(inactiveBytes).entries.has('behavior_packs/bx-'+behaviorId+'/manifest.json'),'Disabling retains the pack files');
  check((await api.prepareWorldCopy(inactiveBytes,{activate:[behaviorId,resourceId]})).activePacks.length===2,'Reactivation resolves embedded dependencies');
  await rejects(()=>api.prepareWorldCopy(editSource,{edits:{SpawnY:300}}),'Campo NBT ausente');
  await rejects(()=>api.prepareWorldCopy(editSource,{edits:{Difficulty:4}}),'faixa permitida');
  sourceFiles.set('level.dat_old',editableLevel);
  await rejects(()=>api.prepareWorldCopy(api.zipStore(sourceFiles),{repair:true}),'pôde ser lido');
  sourceFiles.set('level.dat',new Uint8Array([1,2,3]));
  const repaired=await api.prepareWorldCopy(api.zipStore(sourceFiles),{repair:true});
  const repairedArchive=api.openZip(await repaired.output.arrayBuffer());
  check(repaired.recovered&&Buffer.from(await repairedArchive.entries.get('level.dat').read()).equals(Buffer.from(editableLevel)),'Recovery uses the validated old metadata');
  check(Buffer.from(await repairedArchive.entries.get('db/000002.ldb').read()).equals(Buffer.from(sourceFiles.get('db/000002.ldb'))),'Recovery preserves the LevelDB file byte-for-byte');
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
  const restored=await api.inspect(perf,s,()=>{},{performanceProfile:'performance',fromConsoleBackup:true,isolateLegacySky:true});
  check(api.levelMeta(restored.files.get('level.dat')).meta.serverChunkTickRange===8&&restored.addons.disabled.length===0,'Backup restoration ignores performance settings');
  await fs.writeFile(folder+'/generated-test.zip',packed.bytes);
  return {checks,status:'passed',scope:'Synthetic ZIP, NBT and SFO fixtures; not a console test'};
}
if(typeof module!=='undefined' && require.main===module){
  const fs=require('node:fs/promises'),vm=require('node:vm'),path=require('node:path');
  (async()=>{const context=vm.createContext({TextEncoder,TextDecoder,Uint8Array,Uint32Array,DataView,ArrayBuffer,Blob,DecompressionStream});vm.runInContext(await fs.readFile(path.join(__dirname,'../web/core.js'),'utf8')+'\nglobalThis.api=Bridge;',context);console.log(await runBridgeTests(context.api,fs,path.join(__dirname,'test-data')));})().catch(e=>{console.error(e);process.exitCode=1;});
}
