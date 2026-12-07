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
  await fs.writeFile(folder+'/generated-test.zip',packed.bytes);
  return {checks,status:'passed',scope:'Synthetic ZIP, NBT and SFO fixtures; not a console test'};
}
if(typeof module!=='undefined' && require.main===module){
  const fs=require('node:fs/promises'),vm=require('node:vm'),path=require('node:path');
  (async()=>{const context=vm.createContext({TextEncoder,TextDecoder,Uint8Array,Uint32Array,DataView,ArrayBuffer,Blob,DecompressionStream});vm.runInContext(await fs.readFile(path.join(__dirname,'../web/core.js'),'utf8')+'\nglobalThis.api=Bridge;',context);console.log(await runBridgeTests(context.api,fs,path.join(__dirname,'test-data')));})().catch(e=>{console.error(e);process.exitCode=1;});
}
