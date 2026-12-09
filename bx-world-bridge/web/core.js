/* BX World Bridge 0.1.0 — local preparation of decrypted Bedrock saves. */
'use strict';
const Bridge = (() => {
  const enc = new TextEncoder(), dec = new TextDecoder('utf-8', {fatal:true});
  const LIMIT = 512 * 1024 * 1024, FILE_LIMIT = 256 * 1024 * 1024;
  const LARGE_INPUT = 1536 * 1048576, LARGE_EXPANDED = 2048 * 1048576;
  const SAVE_PAYLOAD = 944 * 1048576, LARGE_ZIP = SAVE_PAYLOAD + 4 * 1048576;
  const fail = message => { throw new Error(message); };
  const u8 = value => value instanceof Uint8Array ? value : new Uint8Array(value);
  const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const table = Uint32Array.from({length:256}, (_,i) => { for(let j=0;j<8;j++) i=i&1 ? 0xedb88320^(i>>>1) : i>>>1; return i>>>0; });
  function crc32(bytes) { let c=0xffffffff; for(let i=0;i<bytes.length;i++)c=table[(c^bytes[i])&255]^(c>>>8); return (c^0xffffffff)>>>0; }
  async function archiveFingerprint(blob){
    let c=0xffffffff;
    for(let at=0;at<blob.size;at+=4*1048576){const data=new Uint8Array(await blob.slice(at,at+4*1048576).arrayBuffer());for(let i=0;i<data.length;i++)c=table[(c^data[i])&255]^(c>>>8);}
    return ((c^0xffffffff)>>>0).toString(16).padStart(8,'0');
  }
  function pathOK(path) {
    if(!path || path.startsWith('/') || /[\\:\u0000-\u001f]/.test(path) || path.split('/').some(p=>p==='..'||p==='.') || path.includes('//')) fail('O ZIP contém um caminho inválido.');
    return path;
  }
  async function inflateRaw(bytes, expected) {
    let ds;
    try { ds = new DecompressionStream('deflate-raw'); }
    catch { fail('Este navegador não descompacta esse ZIP. Abra no Safari, Chrome ou Firefox atualizado.'); }
    const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader();
    const out=new Uint8Array(expected); let p=0;
    try {
      while(true) { const {done,value}=await reader.read(); if(done)break; if(p+value.length>expected)fail('ZIP com tamanho descompactado inconsistente.');out.set(value,p);p+=value.length; }
    } catch(e) { await reader.cancel().catch(()=>{}); throw e; }
    finally {reader.releaseLock();}
    if(p!==expected)fail('ZIP incompleto após descompactar.'); return out;
  }
  function* zipIndex(length, inputLimit, expandedLimit) {
    if(length>inputLimit)fail('Arquivo de entrada acima de '+inputLimit/1048576+' MiB.');
    const tailStart=Math.max(0,length-65557),tail=yield [tailStart,length];
    let d=view(tail);
    if(length<22)fail('Arquivo inválido: selecione um .mcworld ou ZIP.');
    let end=-1;
    for(let p=tail.length-22;p>=0;p--)if(d.getUint32(p,true)===0x06054b50 && p+22+d.getUint16(p+20,true)===tail.length){end=p;break;}
    if(end<0)fail('Não foi possível localizar o índice do ZIP.');
    const count=d.getUint16(end+10,true), cdSize=d.getUint32(end+12,true), start=d.getUint32(end+16,true);
    if(d.getUint16(end+4,true)||d.getUint16(end+6,true)||d.getUint16(end+8,true)!==count)fail('ZIP dividido em partes não é suportado.');
    if(count===65535||start===0xffffffff||cdSize===0xffffffff)fail('ZIP64 não é suportado nesta versão.');
    if(count>12000||cdSize>8*1048576||start+cdSize!==tailStart+end)fail('Índice ZIP inválido ou com arquivos demais.');
    const directory=yield [start,start+cdSize];
    d=view(directory);
    const entries=new Map(),ranges=[];let p=0,total=0;
    for(let i=0;i<count;i++) {
      if(p+46>cdSize||d.getUint32(p,true)!==0x02014b50)fail('Índice ZIP danificado.');
      const flags=d.getUint16(p+8,true), method=d.getUint16(p+10,true), crc=d.getUint32(p+16,true), packed=d.getUint32(p+20,true), size=d.getUint32(p+24,true), nl=d.getUint16(p+28,true), xl=d.getUint16(p+30,true), cl=d.getUint16(p+32,true), offset=d.getUint32(p+42,true);
      if(p+46+nl+xl+cl>cdSize||d.getUint16(p+34,true))fail('Entrada ZIP inválida.');
      const path=pathOK(dec.decode(directory.subarray(p+46,p+46+nl)));
      if(flags&1)fail('ZIP protegido por senha não é suportado.');
      if(method!==0&&method!==8)fail('Use um ZIP comum, com compressão Deflate ou sem compressão.');
      if(entries.has(path))fail('O ZIP contém nomes de arquivo duplicados.');
      if((total+=size)>expandedLimit)fail('O ZIP ultrapassa '+expandedLimit/1048576+' MiB descompactados.');
      if(offset+30+nl>start)fail('Cabeçalho local do ZIP inválido.');
      const local=yield [offset,offset+30+nl],header=view(local);
      if(header.getUint32(0,true)!==0x04034b50)fail('Cabeçalho local do ZIP inválido.');
      const localNL=header.getUint16(26,true),dataStart=offset+30+localNL+header.getUint16(28,true);
      if(localNL!==nl||dataStart+packed>start||header.getUint16(8,true)!==method||header.getUint16(6,true)!==flags||dec.decode(local.subarray(30))!==path)fail('Cabeçalhos ZIP inconsistentes.');
      if((d.getUint32(p+38,true)>>>16 & 0xf000)===0xa000)fail('Links simbólicos não são suportados.');
      ranges.push([offset,dataStart+packed]);
      if(path.endsWith('/')&&size)fail('Diretório ZIP contém dados inesperados.');
      if(method===0&&packed!==size)fail('Tamanho ZIP sem compressão inconsistente.');
      entries.set(path,{path,size,crc,method,dataStart,packed});
      p+=46+nl+xl+cl;
    }
    if(p!==cdSize)fail('Tamanho do índice ZIP inconsistente.');
    ranges.sort((a,b)=>a[0]-b[0]);for(let i=1;i<ranges.length;i++)if(ranges[i][0]<ranges[i-1][1])fail('Entradas ZIP sobrepostas.');
    for(const path of entries.keys()){const parts=path.split('/');if(path.endsWith('/')&&entries.has(path.slice(0,-1)))fail('Conflito de arquivo e diretório no ZIP.');for(let i=1;i<parts.length;i++)if(parts[i]&&entries.has(parts.slice(0,i).join('/')))fail('Conflito de arquivo e diretório no ZIP.');}
    return {entries,total};
  }
  function zipEntry(entry,payload,load){
    const {path,size,crc,method}=entry;
    return {path,size,crc,method,packedData:payload,read:async()=>{
      const data=await load(payload),out=method===0?data:await inflateRaw(data,size);
      if(out.length!==size||crc32(out)!==crc)fail('Falha de integridade no arquivo '+path);
      return out;
    }};
  }
  function openZip(input){
    const bytes=u8(input),reader=zipIndex(bytes.length,FILE_LIMIT,LIMIT);
    let step=reader.next();
    while(!step.done)step=reader.next(bytes.subarray(...step.value));
    const zip=step.value;
    for(const [path,e] of zip.entries)zip.entries.set(path,zipEntry(e,bytes.subarray(e.dataStart,e.dataStart+e.packed),data=>data));
    return zip;
  }
  async function openMapFile(file){
    const load=async blob=>new Uint8Array(await blob.arrayBuffer());
    const reader=zipIndex(file.size,LARGE_INPUT,LARGE_EXPANDED);
    let step=reader.next();
    while(!step.done)step=reader.next(await load(file.slice(...step.value)));
    const zip=step.value;
    for(const [path,e] of zip.entries)zip.entries.set(path,zipEntry(e,file.slice(e.dataStart,e.dataStart+e.packed),load));
    return zip;
  }
  function zipStore(files, asBlob=false, reuse=null, packedFiles=null) {
    const records=[], parts=[];let pos=0,total=0;
    if(files.size>12000)fail('Arquivos demais na saída.');
    for(const [path,data0] of files) {
      pathOK(path);
      const name=enc.encode(path),entry=packedFiles?.get(path),data=entry?null:u8(data0),prior=reuse?.get(path);
      const kept=entry||(prior&&prior.data===data0&&prior.entry.method===8&&prior.entry.packedData.length<data.length?prior.entry:null);
      const size=entry?entry.size:data.length,payload=kept?kept.packedData:data,method=kept?kept.method:0;
      const packedSize=payload.size??payload.length,crc=kept?kept.crc:crc32(data);
      if(name.length>65535||(total+=size)>(packedFiles?LARGE_EXPANDED:LIMIT))fail('Pacote de saída acima do limite.');
      const h=new Uint8Array(30+name.length),d=view(h);d.setUint32(0,0x04034b50,true);d.setUint16(4,20,true);d.setUint16(6,0x800,true);d.setUint16(8,method,true);d.setUint16(12,33,true);d.setUint32(14,crc,true);d.setUint32(18,packedSize,true);d.setUint32(22,size,true);d.setUint16(26,name.length,true);h.set(name,30);
      const c=new Uint8Array(46+name.length),v=view(c);v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,0x800,true);v.setUint16(10,method,true);v.setUint16(14,33,true);v.setUint32(16,crc,true);v.setUint32(20,packedSize,true);v.setUint32(24,size,true);v.setUint16(28,name.length,true);v.setUint32(42,pos,true);c.set(name,46);
      parts.push(h,payload);records.push(c);pos+=h.length+packedSize;
    }
    const cd=records.reduce((s,r)=>s+r.length,0),end=new Uint8Array(22),d=view(end);d.setUint32(0,0x06054b50,true);d.setUint16(8,files.size,true);d.setUint16(10,files.size,true);d.setUint32(12,cd,true);d.setUint32(16,pos,true);
    if(asBlob)return new Blob([...parts,...records,end],{type:'application/zip'});
    const out=new Uint8Array(pos+cd+22);let p=0;for(const a of [...parts,...records,end]){out.set(a,p);p+=a.length;}return out;
  }
  function parseSFO(raw) {
    const b=u8(raw),d=view(b);if(b.length<20||d.getUint32(0,true)!==0x46535000)fail('O console retornou um param.sfo inválido. Atualize a lista de mundos.');
    const kt=d.getUint32(8,true),dt=d.getUint32(12,true),n=d.getUint32(16,true),fields=new Map();
    if(n>512||20+n*16>kt||kt>dt||dt>b.length)fail('Estrutura do param.sfo inválida.');
    for(let i=0;i<n;i++) {const p=20+16*i,k=kt+d.getUint16(p,true),fmt=d.getUint16(p+2,true),len=d.getUint32(p+4,true),max=d.getUint32(p+8,true),at=dt+d.getUint32(p+12,true);let e=k;while(e<dt&&b[e])e++;if(k>=dt||e===dt||len>max||at+max>b.length)fail('Campo do param.sfo inválido.');const name=dec.decode(b.subarray(k,e));if(fields.has(name))fail('param.sfo com campos duplicados.');fields.set(name,{fmt,at,len,max,text:fmt===0x204?dec.decode(b.subarray(at,at+len)).replace(/\0+$/,''):null});}
    return fields;
  }
  function levelMeta(raw) {
    const b=u8(raw);if(b.length<12||b.length>16*1024*1024)fail('level.dat inválido ou grande demais.');const header=view(b),len=header.getUint32(4,true);if(len!==b.length-8)fail('level.dat incompleto ou com tamanho inesperado.');const d=new DataView(b.buffer,b.byteOffset+8,len);let p=0,budget=100000;const offsets=Object.create(null);
    const need=n=>{if(n<0||p+n>len)fail('NBT incompleto no level.dat.');};
    const read=(kind,n)=>{need(n);const v=d[kind](p,true);p+=n;return v;};
    const str=()=>{const n=read('getUint16',2);need(n);const s=dec.decode(b.subarray(8+p,8+p+n));p+=n;return s;};
    const count=()=>{const n=read('getInt32',4);if(n<0||n>100000)fail('Lista NBT acima do limite.');return n;};
    function tag(t,depth=0){if(depth>64||--budget<0)fail('NBT complexo demais.');switch(t){case 1:return read('getInt8',1);case 2:return read('getInt16',2);case 3:return read('getInt32',4);case 4:need(8);p+=8;return null;case 5:return read('getFloat32',4);case 6:return read('getFloat64',8);case 7:{const n=count();need(n);p+=n;return null;}case 8:return str();case 9:{const type=read('getUint8',1),n=count();return Array.from({length:n},()=>tag(type,depth+1));}case 10:{const o=Object.create(null);while(true){const st=read('getUint8',1);if(!st)return o;const name=str();if(depth===0){if(Object.prototype.hasOwnProperty.call(offsets,name))offsets[name]=null;else offsets[name]={type:st,offset:8+p};}o[name]=tag(st,depth+1);} }case 11:return Array.from({length:count()},()=>read('getInt32',4));case 12:{const n=count();need(n*8);p+=n*8;return null;}default:fail('Tipo NBT desconhecido: '+t);}}
    if(read('getUint8',1)!==10)fail('level.dat não é um mundo Bedrock compatível.');str();const meta=tag(10);if(p!==len)fail('Dados NBT extras no level.dat.');return {storage:header.getUint32(0,true),meta,offsets};
  }
  const version = m => {const v=m.lastOpenedWithVersion;if(!Array.isArray(v)||v.length<3||!v.every(x=>Number.isInteger(x)&&x>=0))fail('Não foi possível comparar as versões dos mundos. Abra e salve ambos nos jogos de origem.');return v.slice(0,3);};
  const compare=(a,b)=>{for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i]?1:-1;return 0;};
  const ignored=p=>p.startsWith('__MACOSX/')||p.split('/').some(s=>s==='.DS_Store'||s.startsWith('._'));
  function recoverableRoot(zip){const roots=new Set();for(const p of zip.entries.keys())if(!ignored(p)&&/(^|\/)level\.dat(?:_old)?$/.test(p)){const root=p.slice(0,p.lastIndexOf('/')+1);if([...zip.entries.keys()].some(n=>n.startsWith(root+'db/')&&!n.endsWith('/')))roots.add(root);}if(roots.size!==1)fail('Selecione um único mundo com level.dat ou level.dat_old e pasta db/.');return [...roots][0];}
  function worldRoot(zip){const roots=[...zip.entries.keys()].filter(p=>!ignored(p)&&/(^|\/)level\.dat$/.test(p)).map(p=>p.slice(0,-9)).filter(root=>[...zip.entries.keys()].some(p=>p.startsWith(root+'db/')&&!p.endsWith('/')));if(roots.length!==1)fail('Selecione um único mundo Bedrock com level.dat e pasta db/.');return roots[0];}
  // Analyze embedded pack metadata without executing scripts or altering source files.
  async function auditPacks(world,root) {
    const packs=[],issues=[],active=[],refs={},blocked=[];
    const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
    const ver=v=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isInteger(x)&&x>=0);
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const read=async p=>{const e=world.entries.get(root+p);if(!e)return null;if(e.size>1048576)throw Error('JSON acima de 1 MiB');return JSON.parse(dec.decode(await e.read()).replace(/^\uFEFF/,''));};
    const names=[...world.entries.keys()].filter(x=>x.startsWith(root)).map(x=>x.slice(root.length));
    for(const [kind,file] of [['resource','world_resource_packs.json'],['behavior','world_behavior_packs.json']]){
      try{const list=await read(file);if(list!==null&&!Array.isArray(list))throw Error('lista inválida');refs[kind]=list||[];for(const r of refs[kind]){if(!r||!uuid(r.pack_id)||!ver(r.version)){issues.push('Referência inválida em '+file);blocked.push(file);continue;}active.push({kind,id:r.pack_id.toLowerCase(),version:r.version,subpack:r.subpack});}}
      catch(e){issues.push(file+': '+e.message);blocked.push(file);refs[kind]=[];}
    }
    const folders=new Map();
    for(const n of names)if(/^(resource_packs|behavior_packs)\/[^/]+\//.test(n)){const folder=n.split('/').slice(0,2).join('/');if(!folders.has(folder))folders.set(folder,[]);folders.get(folder).push(n.slice(folder.length+1));}
    for(const [folder,content] of folders){
      const kind=folder.startsWith('resource')?'resource':'behavior';
      try{
        const m=await read(folder+'/manifest.json');
        if(!m||!m.header||!uuid(m.header.uuid)||!ver(m.header.version)||!Array.isArray(m.modules)||!m.modules.length)throw Error('manifesto ausente ou inválido');
        const id=m.header.uuid.toLowerCase(),modules=m.modules.map(x=>x?.type),deps=Array.isArray(m.dependencies)?m.dependencies:[];
        const modulesValid=m.modules.every(x=>x&&uuid(x.uuid)&&ver(x.version));
        const dependenciesValid=(m.dependencies===undefined||Array.isArray(m.dependencies))&&deps.every(d=>d&&((uuid(d.uuid)&&ver(d.version))||(typeof d.module_name==='string'&&(typeof d.version==='string'||ver(d.version)))));
        if(!modulesValid)issues.push(folder+': módulo com UUID ou versão inválida');
        const legacy=content.some(n=>/^shaders\/(?:glsl|hlsl)\//i.test(n));
        const sky=content.some(n=>/(^|\/)(?:sky\.(?:material|fsh|vsh|vertex|fragment)|textures\/environment\/(?:overworld_cubemap\/|sun\.png|moon_phases\.png))/i.test(n));
        const cubes=content.filter(n=>/^textures\/environment\/overworld_cubemap\/cubemap_[0-5]\.png$/i.test(n));
        const missing=cubes.length?[0,1,2,3,4,5].filter(i=>!cubes.some(n=>n.toLowerCase().endsWith('/cubemap_'+i+'.png'))):[];
        const enabled=active.some(r=>r.kind===kind&&r.id===id&&same(r.version,m.header.version));
        const pack={folder,kind,id,name:String(m.header.name||folder),version:m.header.version,modules,modulesValid,dependenciesValid,dependencies:deps,enabled,legacy,sky,missingCubemap:missing,hasSubpacks:Array.isArray(m.subpacks)&&m.subpacks.length>0};
        packs.push(pack);
        if(enabled&&legacy)issues.push(pack.name+': shader GLSL/HLSL legado; compatibilidade RenderDragon não garantida.');
        if(enabled&&missing.length)issues.push(pack.name+': faces cubemap ausentes: '+missing.join(', '));
        if(modules.includes('script')||deps.some(d=>d?.module_name))issues.push(pack.name+': Script API requer teste na versão do console.');
        for(const sub of Array.isArray(m.subpacks)?m.subpacks:[])if(typeof sub?.folder_name==='string'&&!content.some(n=>n.startsWith('subpacks/'+sub.folder_name+'/')))issues.push(pack.name+': subpack ausente '+sub.folder_name);
      }catch(e){issues.push(folder+': '+e.message);blocked.push(folder);}
    }
    for(const r of active){
      const matches=packs.filter(p=>p.kind===r.kind&&p.id===r.id&&same(p.version,r.version));
      if(matches.length!==1)issues.push('Pacote ativo '+r.id+' '+r.version.join('.')+': '+(matches.length?'duplicado':'não incluído ou manifesto inválido'));
      if(matches.length===1&&r.subpack&&!names.some(n=>n.startsWith(matches[0].folder+'/subpacks/'+r.subpack+'/')))issues.push(matches[0].name+': subpack ativo ausente '+r.subpack);
    }
    for(const p of packs)for(const d of p.dependencies)if(uuid(d?.uuid)&&!packs.some(q=>q.id===d.uuid.toLowerCase()&&same(q.version,d.version)))issues.push(p.name+': dependência ausente '+d.uuid);
    const uncertain=blocked.length>0||active.some(r=>packs.filter(p=>p.kind===r.kind&&p.id===r.id&&same(p.version,r.version)).length!==1)||packs.some(p=>!p.modulesValid||!p.dependenciesValid);
    const dependencyIds=new Set(packs.flatMap(p=>p.dependencies.filter(d=>uuid(d?.uuid)).map(d=>d.uuid.toLowerCase())));
    const isolationCandidates=uncertain?[]:packs.filter(p=>p.enabled&&p.kind==='resource'&&p.modulesValid&&p.modules.every(t=>t==='resources')&&!dependencyIds.has(p.id)&&p.dependencies.length===0&&packs.filter(q=>q.id===p.id).length===1&&active.filter(r=>r.id===p.id).length===1).map(p=>p.id);
    const candidates=packs.filter(p=>isolationCandidates.includes(p.id)&&p.legacy&&p.sky).map(p=>p.id);
    const activationCandidates=uncertain?[]:packs.filter(p=>!p.enabled&&p.kind==='resource'&&p.modulesValid&&p.dependenciesValid&&p.modules.every(t=>t==='resources')&&!p.dependencies.length&&!p.hasSubpacks&&!p.legacy&&!p.missingCubemap.length&&packs.filter(q=>q.id===p.id).length===1&&!active.some(r=>r.id===p.id)).map(p=>p.id);
    // A reference not in the embedded active stack may still resolve to vanilla or global packs.
    const embedded=new Set();
    for(const p of packs.filter(p=>p.enabled&&p.kind==='resource'))for(const n of names.filter(n=>n.startsWith(p.folder+'/'))){const rel=n.slice(p.folder.length+1);embedded.add(rel);embedded.add(rel.replace(/\.(png|tga|jpg|jpeg)$/i,''));}
    const unresolved=[];let unresolvedCount=0,registryErrors=0;
    for(const p of packs.filter(p=>p.enabled&&p.kind==='resource'))for(const file of ['textures/terrain_texture.json','textures/item_texture.json']){
      try{
        const value=await read(p.folder+'/'+file);if(value===null)continue;
        if(!value.texture_data||typeof value.texture_data!=='object'||Array.isArray(value.texture_data))throw Error('texture_data inválido');
        const paths=new Set();
        function collect(v,depth=0){if(depth>5||paths.size>=20000)return;if(typeof v==='string'&&v.startsWith('textures/'))paths.add(v);else if(Array.isArray(v))for(const x of v)collect(x,depth+1);else if(v&&typeof v==='object'&&typeof v.path==='string')collect(v.path,depth+1);}
        for(const x of Object.values(value.texture_data))collect(x?.textures);
        for(const n of paths){if(embedded.has(n)||embedded.has(n.replace(/\.(png|tga|jpg|jpeg)$/i,'')))continue;unresolvedCount++;if(unresolved.length<30)unresolved.push({pack:p.name,path:n});}
      }catch(e){registryErrors++;if(issues.length<100)issues.push(p.name+': registro de texturas não verificável ('+file+').');}
    }
    return {packs,issues:[...new Set(issues)],active,candidates,isolationCandidates,activationCandidates,textureReferences:{unresolvedCount,examples:unresolved,registryErrors,note:'Ausentes nos pacotes incorporados ativos; podem existir no jogo base, subpacks ou recursos globais.'},disabled:[],refs,uncertain};
  }
  // Hardware profiles never isolate packs or reduce texture resolution.
  function hardwareProfile(selection='auto',detected='unknown'){
    const manual=['fat','slim','pro'].includes(selection);
    const model=manual?selection:detected==='pro'?'pro':detected==='standard'?'standard':'unknown';
    return {model,source:manual?'manual':model==='unknown'?'fallback':'detected',simulation:model==='pro'?'simulation-pro':'simulation-only',fps:model==='pro'?'quality':'balanced',simulationCap:model==='pro'?6:4};
  }
  function performanceProfile(value){return ({fat:'simulation-only',slim:'simulation-only',pro:'simulation-pro',auto:'simulation-only'})[value]||(['balanced','performance','simulation-only','simulation-pro'].includes(value)?value:'original');}
  const crcTableC=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0x82f63b78^(i>>>1):i>>>1;return i>>>0;});
  function crc32c(bytes){let c=0xffffffff;for(const b of bytes)c=crcTableC[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
  function checkTable(raw){
    const b=u8(raw),end=b.length-48;
    if(end<0||Array.from(b.slice(-8),x=>x.toString(16).padStart(2,'0')).join('')!=='57fb808b247547db')return {ok:false,reason:'footer inválido'};
    let p=end;const handles=[];
    function varint(){let n=0,m=1;for(let i=0;i<10&&p<end+40;i++){const x=b[p++];n+=(x&127)*m;if(!Number.isSafeInteger(n))throw Error('varint excede limite');if(!(x&128))return n;m*=128;}throw Error('varint incompleto');}
    try{
      for(let i=0;i<2;i++){const offset=varint(),size=varint();if(!size||offset>end||size>end-offset-5)throw Error('bloco fora da tabela');handles.push({offset,size});}
      if(handles[0].offset+handles[0].size+5>handles[1].offset)throw Error('blocos sobrepostos ou fora de ordem');
      for(const h of handles){const at=h.offset+h.size+1,crc=crc32c(b.subarray(h.offset,at)),masked=(((crc>>>15)|(crc<<17))+0xa282ead8)>>>0;if(view(b).getUint32(at,true)!==masked)throw Error('CRC32C de bloco de índice inválido');}
      return {ok:true,blocks:2};
    }catch(e){return {ok:false,reason:e.message};}
  }

  // Only simple standalone item texture packs are eligible; unknown assets and
  // aliases are intentionally excluded. The browser provides the PNG encoder.
  async function optimizeItemTextures(files,resize,onProgress=()=>{}){
    if(typeof resize!=='function')fail('Codificador PNG não disponível.');
    const audit=await auditPacks(archiveFromMap(files),''),changes=[],skipped=[];let pixelsBefore=0,pixelsAfter=0,examined=0;
    for(const pack of audit.packs){
      if(!pack.enabled||pack.kind!=='resource'||!audit.isolationCandidates.includes(pack.id)||pack.hasSubpacks||pack.legacy||pack.sky)continue;
      const prefix=pack.folder+'/',names=[...files.keys()].filter(n=>n.startsWith(prefix)).map(n=>n.slice(prefix.length));
      if(names.some(n=>!['manifest.json','pack_icon.png','textures/item_texture.json'].includes(n)&&!/^textures\/items\/[a-z0-9_/-]+\.png$/.test(n))){skipped.push(pack.name+': contém outros tipos de recursos');continue;}
      const registry=files.get(prefix+'textures/item_texture.json');if(!registry)continue;
      let data;try{data=JSON.parse(dec.decode(registry));}catch{continue;}
      const items=data?.texture_data;if(!items||typeof items!=='object'||Array.isArray(items))continue;
      const refs=new Set();for(const item of Object.values(items)){const t=item?.textures;if(typeof t==='string'&&/^textures\/items\/[a-z0-9_/-]+$/.test(t))refs.add(t+'.png');}
      for(const rel of refs){
        if(examined>=24)break;
        const path=prefix+rel,b=files.get(path);if(!b||b.length>8*1048576)continue;
        const header=textureHeader(b);if(!header||header.width!==header.height||header.width<256||header.width>2048)continue;
        if(audit.packs.some(q=>q.enabled&&q.folder!==pack.folder&&files.has(q.folder+'/'+rel)))continue;
        let plan;try{plan=textureResizePlan(b,2);}catch{continue;}
        examined++;
        try{
          const resized=u8(await resize(b,plan));
          const h=textureHeader(resized);
          if(!h||h.width!==plan.width||h.height!==plan.height||resized.length>=b.length){skipped.push(path+': sem redução válida');continue;}
          textureResizePlan(resized,2); // verifies static complete PNG output
          files.set(path,resized);pixelsBefore+=plan.before;pixelsAfter+=plan.after;changes.push({path,before:[header.width,header.height],after:[h.width,h.height],inputBytes:b.length,outputBytes:resized.length});
          onProgress('Texturas reduzidas: '+changes.length);
        }catch(e){skipped.push(path+': '+e.message);}
      }
    }
    return {changes,skipped:skipped.slice(0,40),pixelsBefore,pixelsAfter,scope:'Somente texturas quadradas de itens em pacotes gráficos simples e independentes. Estimativa RGBA, não FPS ou VRAM medidos.'};
  }
  function regionSummary(chunks,entities){
    const regions=new Map(),hotspots=new Map(),seen=new Set();
    const get=(dim,x,z)=>{const rx=Math.floor(x/32),rz=Math.floor(z/32),key=[dim,rx,rz].join(',');if(!regions.has(key))regions.set(key,{dimension:dim,regionX:rx,regionZ:rz,chunks:0,actors:0});return regions.get(key);};
    for(const c of chunks){if(![c.dim,c.x,c.z].every(Number.isSafeInteger))continue;const key=[c.dim,c.x,c.z].join(',');if(seen.has(key))continue;seen.add(key);get(c.dim,c.x,c.z).chunks++;}
    let located=0;
    for(const e of entities){
      const p=e.summary?.position,d=e.summary?.dimension;
      if(!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite)||!Number.isSafeInteger(d))continue;
      const x=Math.floor(p[0]/16),z=Math.floor(p[2]/16);if(!Number.isSafeInteger(x)||!Number.isSafeInteger(z))continue;
      get(d,x,z).actors++;located++;
      const key=[d,x,z].join(',');
      if(!hotspots.has(key))hotspots.set(key,{dimension:d,chunkX:x,chunkZ:z,blockX:x*16,blockZ:z*16,actors:0,types:new Map()});
      const h=hotspots.get(key);h.actors++;const type=String(e.summary?.name||'desconhecido').slice(0,128);
      h.types.set(type,(h.types.get(type)||0)+1);
    }
    const ranked=[...hotspots.values()].sort((a,b)=>b.actors-a.actors||a.dimension-b.dimension||a.chunkX-b.chunkX||a.chunkZ-b.chunkZ).slice(0,30).map(h=>({...h,types:[...h.types].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([name,count])=>({name,count}))}));
    return {regions:[...regions.values()].sort((a,b)=>b.actors-a.actors||b.chunks-a.chunks).slice(0,30),hotspots:ranked,located,observedActors:entities.length,uniqueChunks:seen.size,unlocatedActors:entities.length-located,scope:'Cobertura de chunks e concentração de atores observados; coordenadas indicam onde investigar. Não é medição de lag nem contagem completa de entidades. Nenhum ator ou chunk é removido.'};
  }
  function comparePerformance(before,after){
    const fields=['simulationDistance','activeTextureCount','activeRGBABytes','databaseBytes','databaseTables','particleFiles','animationFiles','texturePathConflicts'];
    return Object.fromEntries(fields.map(k=>[k,{before:before?.[k]??null,after:after?.[k]??null}]));
  }
  function playerAttribute(root,name){
    const a=root.Attributes;if(a?.type!==9)return null;
    const matches=a.value.filter(t=>t.type===10&&t.value.Name?.type===8&&t.value.Name.value===name);
    return matches.length===1?matches[0].value:null;
  }

  function textureResizePlan(raw,factor){
    const t=textureHeader(u8(raw));if(!t||![2,4].includes(factor)||t.width>8192||t.height>8192||t.rgbaBytes>64*1048576||t.width%factor||t.height%factor||Math.min(t.width,t.height)/factor<16)fail('PNG ou dimensões incompatíveis com redução proporcional.');
    const b=u8(raw),v=view(b);let p=8,ended=false;
    while(p+12<=b.length){const len=v.getUint32(p),type=v.getUint32(p+4);if(len>b.length-p-12)fail('PNG incompleto.');if(type===0x6163544c)fail('PNG animado não suportado.');p+=12+len;if(type===0x49454e44){ended=true;break;}}
    if(!ended||p!==b.length)fail('PNG sem final válido.');
    return {width:t.width/factor,height:t.height/factor,before:t.rgbaBytes,after:t.rgbaBytes/(factor*factor)};
  }
  function textureHeader(data){
    if(data.length<33)return null;
    const d=new DataView(data.buffer,data.byteOffset,data.byteLength);
    if(d.getUint32(0)!==0x89504e47||d.getUint32(4)!==0x0d0a1a0a||d.getUint32(8)!==13||d.getUint32(12)!==0x49484452)return null;
    const width=d.getUint32(16),height=d.getUint32(20);
    if(!width||!height||width>65536||height>65536)return null;
    return {width,height,rgbaBytes:width*height*4};
  }
  function performanceReport(stats,addons,wm){
    const packs=addons.packs.map(p=>({...p,textureStats:stats.packs.get(p.folder)||{count:0,rgbaBytes:0,maxTexture:null,large:[]}}));
    const active=packs.filter(p=>p.enabled);
    const unknownActive=addons.active.some(r=>packs.filter(p=>p.kind===r.kind&&p.id===r.id&&JSON.stringify(p.version)===JSON.stringify(r.version)).length!==1);
    const deps=new Set(packs.flatMap(p=>p.dependencies.filter(d=>typeof d?.uuid==='string').map(d=>d.uuid.toLowerCase())));
    const heavyCandidates=addons.uncertain||unknownActive?[]:active.filter(p=>addons.isolationCandidates.includes(p.id)&&!deps.has(p.id)&&p.textureStats.maxTexture?.rgbaBytes>=16*1048576).map(p=>p.id);
    return {simulationDistance:Number.isInteger(wm.meta.serverChunkTickRange)?wm.meta.serverChunkTickRange:null,databaseBytes:stats.databaseBytes,databaseTables:stats.databaseTables,tableChecks:stats.tableChecks,particleFiles:stats.particleFiles,animationFiles:stats.animationFiles,texturePathConflicts:stats.texturePathConflicts,activeTextureCount:active.reduce((n,p)=>n+p.textureStats.count,0),activeRGBABytes:active.reduce((n,p)=>n+p.textureStats.rgbaBytes,0),heavyCandidates,isolation:active.filter(p=>addons.isolationCandidates.includes(p.id)).map(p=>({id:p.id,name:p.name,rgbaBytes:p.textureStats.rgbaBytes,legacySky:p.legacy&&p.sky,heavy:heavyCandidates.includes(p.id)})).sort((a,b)=>Number(b.legacySky)-Number(a.legacySky)||Number(b.heavy)-Number(a.heavy)||b.rgbaBytes-a.rgbaBytes),packs:packs.map(p=>({id:p.id,name:p.name,enabled:p.enabled,...p.textureStats})),notes:['Estimativa RGBA de PNG, não consumo medido de VRAM.','CRC do ZIP, assinatura e checagem dos blocos de índice/metaíndice; não valida dados internos dos chunks.','Distância de renderização e modo gráfico são configurados no jogo.']};
  }
  function tuneSimulation(files,profile,report,warnings){
    const cap=['performance','simulation-only'].includes(profile)?4:['balanced','simulation-pro'].includes(profile)?6:null;
    if(cap===null)return;
    const raw=files.get('level.dat'),parsed=levelMeta(raw),tag=parsed.offsets.serverChunkTickRange,before=parsed.meta.serverChunkTickRange;
    if(!tag||tag.type!==3||!Number.isInteger(before)||before<4||before>32){warnings.push('Distância de simulação não reconhecida; mantida sem alteração.');return;}
    if(before<=cap)return;
    const copy=new Uint8Array(raw);new DataView(copy.buffer).setInt32(tag.offset,cap,true);
    if(levelMeta(copy).meta.serverChunkTickRange!==cap)fail('Falha ao verificar ajuste de simulação.');
    files.set('level.dat',copy);report.simulationChange={before,after:cap};
    warnings.push('Simulação reduzida de '+before+' para '+cap+' chunks na nova cópia. Pode alterar alcance de fazendas e entidades.');
  }
  function selectWorldPacks(world,root,remove){
    if(!remove)return {world,removedPackEntries:null};
    const entries=new Map();
    let removedPackEntries=0;
    for(const [path,entry] of world.entries){
      const relative=path.startsWith(root)?path.slice(root.length):'';
      if(/^(?:resource_packs|behavior_packs|skin_packs)(?:\/|$)/i.test(relative)
        || /^world_(?:resource|behavior)_pack(?:s|_history)\.json$/i.test(relative)){
        if(!path.endsWith('/'))removedPackEntries++;
        continue;
      }
      entries.set(path,entry);
    }
    return {world:{...world,entries},removedPackEntries};
  }
  function packRemovalNotice(removed){
    return 'Cópia sem pacotes do mundo: '+removed+' arquivos de packs ou referências removidos. Blocos, itens e criaturas personalizados podem sumir ao abrir a cópia.';
  }
  async function scanWorld(world,root,wm,onProgress,options={},keepFiles=false) {
    const files=new Map(),warnings=[];let tables=0,checked=0,expanded=0;const names=new Set();const stats={packs:new Map(),databaseBytes:0,databaseTables:0,tableChecks:{passed:0,suspect:0,examples:[]},particleFiles:0,animationFiles:0,texturePathConflicts:0};const texturePaths=new Set();
    onProgress('Verificando os dados do mundo…');
    for(const [path,entry] of world.entries){if(!path.startsWith(root)||path.endsWith('/')||ignored(path))continue;const rel=path.slice(root.length);if(rel==='sce_sys'||rel.startsWith('sce_sys/')){if(options.fromConsoleBackup)continue;fail('O mapa de celular contém metadados de PS4 inesperados.');}if(enc.encode(rel).length>180||rel.split('/').length>32)fail('Caminho do mundo acima do limite do PS4: '+rel);const data=await entry.read();checked++;expanded+=data.length;names.add(rel);if(rel.startsWith('db/'))stats.databaseBytes+=data.length;const folder=/^resource_packs\/[^/]+\//.exec(rel)?.[0]?.slice(0,-1);if(folder){const rp=rel.slice(folder.length+1);if(/^particles\/.*\.json$/i.test(rp))stats.particleFiles++;if(/^(animations|animation_controllers)\/.*\.json$/i.test(rp))stats.animationFiles++;if(/^textures\/.*\.png$/i.test(rp)){const key=rp.toLowerCase();if(texturePaths.has(key))stats.texturePathConflicts++;texturePaths.add(key);}}if(folder&&/\.png$/i.test(rel)&&!rel.endsWith('/pack_icon.png')){const tex=textureHeader(data);if(tex){let q=stats.packs.get(folder);if(!q){q={count:0,rgbaBytes:0,maxTexture:null,large:[]};stats.packs.set(folder,q);}q.count++;q.rgbaBytes+=tex.rgbaBytes;const item={path:rel,...tex};if(!q.maxTexture||tex.rgbaBytes>q.maxTexture.rgbaBytes)q.maxTexture=item;if(tex.rgbaBytes>=4*1048576){q.large.push(item);q.large.sort((a,b)=>b.rgbaBytes-a.rgbaBytes);if(q.large.length>10)q.large.pop();}}}if(/^db\/.*\.(ldb|sst)$/.test(rel)){tables++;const tail=Array.from(data.slice(-8),x=>x.toString(16).padStart(2,'0')).join('');if(tail!=='57fb808b247547db')fail('Banco de dados com formato LevelDB não reconhecido: '+rel);const check=checkTable(data);if(check.ok)stats.tableChecks.passed++;else{stats.tableChecks.suspect++;if(stats.tableChecks.examples.length<20)stats.tableChecks.examples.push({path:rel,reason:check.reason});}}if(keepFiles||rel==='db/CURRENT'||rel==='world_behavior_packs.json'||rel==='world_resource_packs.json')files.set(rel,data);if(checked%64===0)onProgress('Verificando '+checked+' arquivos…');}
    const current=files.get('db/CURRENT');if(!current)fail('O mundo não contém db/CURRENT.');const manifest=dec.decode(current).trim();if(!/^MANIFEST-\d+$/.test(manifest)||!names.has('db/'+manifest))fail('O manifesto do banco de dados está ausente.');
    if(!tables)warnings.push('Mundo sem tabelas .ldb/.sst: os dados podem estar apenas no log. A estrutura interna do banco não foi validada.');
    for(const n of ['world_behavior_packs.json','world_resource_packs.json'])if(files.has(n)){let packs;try{packs=JSON.parse(dec.decode(files.get(n)));}catch{fail(n+' está danificado.');}if(!Array.isArray(packs))fail(n+' precisa conter uma lista.');if(packs.length)warnings.push('O mundo referencia complementos/texturas. Arquivos externos ou protegidos podem faltar no PS4.');}
    if(wm.meta.experiments&&Object.values(wm.meta.experiments).some(v=>v===1||v===true))warnings.push('O mundo usa recursos experimentais; a comparação de versões não garante compatibilidade.');
    stats.databaseTables=tables;return {files,warnings:[...new Set(warnings)],tables,checked,expanded,stats};
  }
  async function inspectMap(input,onProgress=()=>{},options={}) {
    onProgress('Conferindo o ZIP do mapa…');
    const source=openZip(input),root=worldRoot(source),wm=levelMeta(await source.entries.get(root+'level.dat').read());
    const {world,removedPackEntries}=selectWorldPacks(source,root,options.removePacks);
    const v=version(wm.meta);
    const {warnings,tables,checked,expanded,stats}=await scanWorld(world,root,wm,onProgress,options,false);
    if(removedPackEntries!==null)warnings.push(packRemovalNotice(removedPackEntries));
    const addons=await auditPacks(world,root);return {name:String(wm.meta.LevelName||'Mundo sem nome'),worldVersion:v.join('.'),storageVersion:wm.storage,tables,checked,expanded,warnings:[...warnings,...addons.issues],root,addons,removedPackEntries,performance:performanceReport(stats,addons,wm)};
  }
  async function importModel(saveBytes){
    const save=openZip(saveBytes);
    const sfoPaths=[...save.entries.keys()].filter(p=>!ignored(p)&&/(^|\/)sce_sys\/param\.sfo$/.test(p));if(sfoPaths.length!==1)fail('O modelo precisa conter um único save descriptografado, com sce_sys/param.sfo.');
    const prefix=sfoPaths[0].slice(0,-17),fields=parseSFO(await save.entries.get(sfoPaths[0]).read());
    if(fields.get('TITLE_ID')?.text!=='CUSA00265')fail('O modelo não é do CUSA00265. Selecione um mundo criado na sua instalação.');
    const saveId=fields.get('SAVEDATA_DIRECTORY')?.text;if(!/^BedrockWorld[A-Za-z0-9_-]+@P[1-4]$/.test(saveId||''))fail('O modelo não é um save de mundo Bedrock reconhecido.');
    if(!save.entries.get(prefix+'sce_sys/keystone')?.size)fail('O save modelo não contém sce_sys/keystone.');
    if(!save.entries.has(prefix+'level.dat'))fail('O modelo não contém level.dat. Atualize a lista e escolha outro mundo.');
    if([...save.entries.keys()].some(p=>!ignored(p)&&!p.endsWith('/')&&!p.startsWith(prefix)))fail('O modelo contém arquivos fora da pasta de um único mundo.');
    return {save,prefix,saveId};
  }
  // Compare known metadata without copying platform-specific fields or modifying saves.
  function compareNativeMetadata(source,target){
    const keys=['lastOpenedWithVersion','MinimumCompatibleClientVersion','minimumCompatibleClientVersion','NetworkVersion','StorageVersion','serverChunkTickRange','RandomTickSpeed','randomtickspeed','GameType','Difficulty','Generator','baseGameVersion','InventoryVersion','experiments','experiments_ever_used'];
    const value=(w,k)=>{
      const tag=w.offsets[k],v=w.meta[k];
      if(!tag||v===undefined||v===null)return null;
      if(typeof v==='string')return v.slice(0,128);
      if(typeof v==='number'&&Number.isFinite(v))return v;
      if(Array.isArray(v)&&v.length<=16&&v.every(Number.isSafeInteger))return v;
      if(k==='experiments'&&v&&typeof v==='object'&&!Array.isArray(v))return Object.fromEntries(Object.entries(v).filter(([n,x])=>/^[A-Za-z0-9_]{1,80}$/.test(n)&&[0,1].includes(x)).sort(([a],[b])=>a.localeCompare(b)).slice(0,64));
      return null;
    };
    const fields=keys.map(field=>({field,source:value(source,field),reference:value(target,field)})).filter(x=>x.source!==null||x.reference!==null).map(x=>({...x,different:JSON.stringify(x.source)!==JSON.stringify(x.reference)}));
    return {sourceStorage:source.storage,referenceStorage:target.storage,fields,scope:'Comparação somente leitura de campos conhecidos. Divergência não comprova incompatibilidade; versões e configurações não são copiadas.'};
  }
  function comparableEntries(zip,root){
    const files=new Map();
    for(const [path,e] of zip.entries){
      if(!path.startsWith(root)||path.endsWith('/')||ignored(path))continue;
      const rel=path.slice(root.length);
      if(rel==='sce_sys'||rel.startsWith('sce_sys/'))continue;
      files.set(rel,e);
    }
    return files;
  }
  async function compareWorldArchives(source,reference,onProgress=()=>{}){
    const ar=worldRoot(source),br=worldRoot(reference);
    const a=comparableEntries(source,ar),b=comparableEntries(reference,br);
    const metadata=compareNativeMetadata(levelMeta(await a.get('level.dat').read()),levelMeta(await b.get('level.dat').read()));
    const categories={database:{same:0,changed:0,onlySource:0,onlyReference:0},packs:{same:0,changed:0,onlySource:0,onlyReference:0},other:{same:0,changed:0,onlySource:0,onlyReference:0}};
    const examples=[];let compared=0,sourceBytes=0,referenceBytes=0;
    for(const path of new Set([...a.keys(),...b.keys()])){
      const x=a.get(path),y=b.get(path);sourceBytes+=x?.size||0;referenceBytes+=y?.size||0;
      const category=path.startsWith('db/')?'database':/^(resource_packs\/|behavior_packs\/|world_(resource|behavior)_packs\.json$)/.test(path)?'packs':'other';
      const state=!x?'onlyReference':!y?'onlySource':x.size===y.size&&x.crc===y.crc?'same':'changed';
      categories[category][state]++;
      if(state!=='same'&&examples.length<80)examples.push({path,category,state,sourceBytes:x?.size??null,referenceBytes:y?.size??null});
      if(++compared%512===0)onProgress('Comparando índices: '+compared+' arquivos…');
    }
    return {metadata,categories,examples,compared,sourceBytes,referenceBytes,scope:'Índices ZIP: tamanho e CRC32 declarados; somente level.dat relido e validado. Mudanças no LevelDB também podem ocorrer ao jogar ou compactar. Não mede FPS e não prova equivalência lógica do banco.'};
  }
  // The standard import already decompresses and validates every entry.
  // Recheck the DB payload before packaging; never silently replace or omit it.
  function verifyPreparedDatabase(source,root,files){
    const original=comparableEntries(source,root);let count=0,bytes=0;
    for(const [path,e] of original){if(!path.startsWith('db/'))continue;
      const data=files.get(path);if(!data||data.length!==e.size||crc32(data)!==e.crc)fail('Banco alterado durante a preparação: '+path);
      count++;bytes+=data.length;
    }
    for(const path of files.keys())if(path.startsWith('db/')&&!original.has(path))fail('Arquivo inesperado no banco preparado: '+path);
    return {count,bytes,verified:true,scope:'Arquivos db/ conferidos por tamanho e CRC32 antes do empacotamento; não prova compatibilidade de chunks ou desempenho.'};
  }
  function validateVersions(wm,sm){
    const wv=version(wm.meta),sv=version(sm.meta);
    if(compare(wv,sv)>0||wm.storage>sm.storage)fail('O mapa foi salvo numa versão mais recente que o modelo do PS4. Esta ferramenta não faz downgrade.');
    const min=wm.meta.MinimumCompatibleClientVersion||wm.meta.minimumCompatibleClientVersion;
    if(Array.isArray(min)&&min.length>=3&&compare(min,sv)>0)fail('O mapa exige uma versão de Minecraft superior à do modelo.');
    return {wv,sv};
  }
  async function inspect(worldBytes,saveBytes,onProgress=()=>{},options={}){
    onProgress('Conferindo os arquivos ZIP…');
    const source=openZip(worldBytes),{save,prefix,saveId}=await importModel(saveBytes);
    if(source.total+save.total>LIMIT)fail('A soma dos arquivos descompactados ultrapassa 512 MiB.');
    const root=worldRoot(source),{world,removedPackEntries}=selectWorldPacks(source,root,options.removePacks&&!options.fromConsoleBackup);
    const wm=levelMeta(await world.entries.get(root+'level.dat').read()),sm=levelMeta(await save.entries.get(prefix+'level.dat').read());
    const {wv,sv}=validateVersions(wm,sm);
    const {files,warnings,tables,stats}=await scanWorld(world,root,wm,onProgress,options,true);
    if(removedPackEntries!==null)warnings.push(packRemovalNotice(removedPackEntries));
    const reuse=new Map();if(options.reuseCompression)for(const [rel,data] of files){const entry=world.entries.get(root+rel);if(entry?.method===8&&entry.size===data.length)reuse.set(rel,{entry,data});}
    const addons=await auditPacks(world,root);warnings.push(...addons.issues);
    const performance=performanceReport(stats,addons,wm),profile=options.fromConsoleBackup?'original':performanceProfile(options.performanceProfile);performance.profile=profile;
    const ids=new Set(!options.fromConsoleBackup&&(options.isolateLegacySky||['balanced','performance'].includes(profile))?addons.candidates:[]);
    if(profile==='performance')for(const id of performance.heavyCandidates)ids.add(id);
    if(ids.size){const list=addons.refs.resource.filter(r=>!ids.has(String(r?.pack_id).toLowerCase()));files.set('world_resource_packs.json',enc.encode(JSON.stringify(list)));addons.disabled=addons.packs.filter(p=>ids.has(p.id)).map(p=>p.name);warnings.push('Pacotes de recursos isolados na nova cópia: '+addons.disabled.join(', '));}
    tuneSimulation(files,profile,performance,warnings);
    for(const [path,entry] of save.entries)if(path.startsWith(prefix+'sce_sys/')&&!path.endsWith('/')&&!ignored(path))files.set(path.slice(prefix.length),await entry.read());
    const compatibility={metadata:compareNativeMetadata(wm,sm),database:verifyPreparedDatabase(source,root,files)};
    return {files,reuse,prefix,saveId,compatibility,worldVersion:wv.join('.'),ps4Version:sv.join('.'),name:String(wm.meta.LevelName||'Mundo sem nome'),warnings:[...new Set(warnings)],tables,addons,removedPackEntries,performance};
  }
  // Read-only, bounded analysis: the archive directory and pack manifests are
  // inspected without retaining the expanded world or executing pack scripts.
  async function performanceOverview(source,onProgress=()=>{}){
    const root=worldRoot(source),entries=comparableEntries(source,root);
    const meta=levelMeta(await entries.get('level.dat').read()),packs=await auditPacks(source,root);
    const database={bytes:0,tables:0,journals:0,largestTable:0},resources={bytes:0,images:0,particles:0,animations:0},scripts={activePacks:[],files:0,bytes:0},assetBudgets={largestImageBytes:0,geometryFiles:0,activeResourceBytes:0};
    const scriptPacks=packs.packs.filter(p=>p.enabled&&p.kind==='behavior'&&p.modules.includes('script'));
    scripts.activePacks=scriptPacks.map(p=>p.name);
    for(const [path,e] of entries){
      if(path.startsWith('db/')){database.bytes+=e.size;if(/\.(ldb|sst)$/.test(path)){database.tables++;database.largestTable=Math.max(database.largestTable,e.size);}if(/\.log$/.test(path))database.journals++;}
      if(path.startsWith('resource_packs/')){resources.bytes+=e.size;if(/\.(png|tga|jpe?g)$/i.test(path))resources.images++;if(/\/particles\/.*\.json$/i.test(path))resources.particles++;if(/\/(animations|animation_controllers)\/.*\.json$/i.test(path))resources.animations++;}
      if(packs.packs.some(p=>p.enabled&&p.kind==='resource'&&path.startsWith(p.folder+'/'))){
        assetBudgets.activeResourceBytes+=e.size;
        if(/\.(png|tga|jpe?g)$/i.test(path))assetBudgets.largestImageBytes=Math.max(assetBudgets.largestImageBytes,e.size);
        if(/\/models\/.*\.json$/i.test(path))assetBudgets.geometryFiles++;
      }
      if(scriptPacks.some(p=>path.startsWith(p.folder+'/'))&&/\.(js|mjs)$/i.test(path)){scripts.files++;scripts.bytes+=e.size;}
    }
    onProgress('Índice e manifestos analisados.');
    return {name:String(meta.meta.LevelName||'Mundo'),simulationDistance:meta.meta.serverChunkTickRange??null,database,resources,scripts,assetBudgets,packWarnings:packs.issues,scope:'Diagnóstico de índice e manifestos; não mede ticks, FPS, entidades ativas ou integridade lógica do LevelDB. Nenhum script executado.'};
  }
  async function prepareLargeMap(source,options={},template=null){
    const root=worldRoot(source),{world,removedPackEntries}=selectWorldPacks(source,root,options.removePacks);
    const entries=new Map(),files=new Map();
    let expanded=0;
    for(const [path,entry] of world.entries){
      if(!path.startsWith(root)||path.endsWith('/')||ignored(path))continue;
      const rel=path.slice(root.length);
      if(rel==='sce_sys'||rel.startsWith('sce_sys/'))fail('O mapa contém metadados de PS4 inesperados.');
      if(enc.encode(rel).length>180||rel.split('/').length>32)fail('Caminho do mundo acima do limite do PS4: '+rel);
      entries.set(rel,entry);
      files.set(rel,null);
      expanded+=entry.size;
    }
    const header=entries.get('level.dat'),current=entries.get('db/CURRENT');
    if(!header||header.size>16*1048576||!current||current.size>79)fail('Metadados Bedrock ausentes ou inválidos.');
    const wm=levelMeta(await header.read()),name=String(wm.meta.LevelName||'Mundo sem nome');
    const manifest=dec.decode(await current.read()).trim();
    if(!/^MANIFEST-\d+$/.test(manifest)||!entries.has('db/'+manifest))fail('O manifesto do banco de dados está ausente.');
    const warnings=['Índice e metadados básicos conferidos. O receptor verifica os dados durante a extração.'];
    const profile=performanceProfile(options.performanceProfile);
    const optimization={profile};
    if(profile!=='original'){
      // Apply only the bounded metadata transformation here. Pack isolation
      // and resizing are not silently substituted for a selected profile.
      if(!['simulation-only','simulation-pro'].includes(profile))fail('Mapas grandes: escolha Original ou Apenas simulação; alterações de packs exigem uma cópia separada.');
      const metadata=new Map([['level.dat',await header.read()]]);
      tuneSimulation(metadata,profile,optimization,warnings);
      if(optimization.simulationChange){
        files.set('level.dat',metadata.get('level.dat'));
        entries.delete('level.dat');
      }
    }
    if(removedPackEntries!==null)warnings.push(packRemovalNotice(removedPackEntries));
    let wv=version(wm.meta),sv=null,compatibility=null;
    if(template){
      const {save,prefix}=await importModel(template),model=save.entries.get(prefix+'level.dat');
      const sm=levelMeta(await model.read());({wv,sv}=validateVersions(wm,sm));
      compatibility={metadata:compareNativeMetadata(wm,sm),database:{verified:false,scope:'Modo streaming: índice e metadados conferidos; verificação de payload pelo receptor.'}};
      for(const [path,entry] of save.entries){
        if(path.startsWith(prefix+'sce_sys/')&&!path.endsWith('/')&&!ignored(path)){
          const rel=path.slice(prefix.length);
          files.set(rel,await entry.read());
          expanded+=entry.size;
        }
      }
      if(!files.has('levelname.txt')){
        const levelName=enc.encode(name);
        files.set('levelname.txt',levelName);
        expanded+=levelName.length;
      }
      if(expanded>SAVE_PAYLOAD)fail('A cópia passa de 944 MiB descompactados. Remova packs para tentar reduzir o mapa.');
    }
    const bytes=options.verifyOnly?null:zipStore(files,true,null,entries);
    if(template&&bytes.size>LARGE_ZIP)fail('O arquivo preparado excede o limite de envio do PS4.');
    return {bytes,name,expanded,removedPackEntries,warnings,compatibility,optimization,worldVersion:wv.join('.'),ps4Version:sv?.join('.')};
  }
  // Original BX effects using documented Bedrock 1.10 particle components.
  // No external pack source, texture assets, scripts or behavior overrides.
  const fpsId='c7baaf30-30f3-4218-82d7-b76cdb154481',fpsModule='424ebc41-f4b3-431d-865c-d804d2856bf1';
  const fpsProfiles={
    quality:{smoke:36,life:1.0,camp:0},
    balanced:{smoke:24,life:0.8,camp:100,campLife:4},
    extreme:{smoke:12,life:0.55,camp:50,campLife:2.8}
  };
  function fpsPackFiles(profile){
    if(!Object.hasOwn(fpsProfiles,profile))fail('Perfil FPS inválido.');
    const p=fpsProfiles[profile],files=new Map(),write=(path,value)=>files.set(path,enc.encode(JSON.stringify(value)));
    const packVersion=[1,0,1];
    write('manifest.json',{format_version:2,header:{name:'BX FPS Boost - '+profile,description:'BX World Bridge: efeitos de fumaca simplificados; texturas originais preservadas.',uuid:fpsId,version:packVersion,min_engine_version:[1,21,0]},modules:[{type:'resources',uuid:fpsModule,version:packVersion}]});
    function smoke(identifier,cap,life,camp){
      const texture=camp?'textures/particle/campfire_smoke':'textures/particle/particles';
      const billboard=camp?{size:[0.62,0.62],facing_camera_mode:'rotate_xyz',uv:{texture_width:1,texture_height:12,uv:[0,3],uv_size:[1,1]}}:{size:[0.095,0.095],facing_camera_mode:'rotate_xyz',uv:{texture_width:128,texture_height:128,uv:[48,0],uv_size:[8,8]}};
      const components={
        'minecraft:emitter_lifetime_expression':{},
        'minecraft:emitter_rate_manual':{max_particles:cap},
        'minecraft:emitter_shape_point':{direction:[0,1,0]},
        'minecraft:particle_initial_speed':camp?0.65:0.8,
        'minecraft:particle_lifetime_expression':{max_lifetime:life},
        'minecraft:particle_motion_dynamic':{linear_acceleration:[0,0.25,0],linear_drag_coefficient:0.3},
        'minecraft:particle_appearance_billboard':billboard,
        'minecraft:particle_appearance_tinting':{color:camp?[1,1,1,0.85]:[0.55,0.55,0.55,0.85]},
        'minecraft:particle_appearance_lighting':{}
      };
      return {format_version:'1.10.0',particle_effect:{description:{identifier,basic_render_parameters:{material:'particles_alpha',texture}},components}};
    }
    write('particles/basic_smoke.json',smoke('minecraft:basic_smoke_particle',p.smoke,p.life,false));
    if(p.camp)write('particles/campfire_smoke.json',smoke('minecraft:campfire_smoke_particle',p.camp,p.campLife,true));
    return {files,version:packVersion,profile};
  }
  function createFPSPack(profile){return zipStore(fpsPackFiles(profile).files,true);}
  async function prepareFPSWorld(source,profile,onProgress=()=>{}){
    const root=worldRoot(source),original=comparableEntries(source,root),wm=levelMeta(await original.get('level.dat').read());
    if(compare(version(wm.meta),[1,21,0])<0)fail('BX FPS Boost requer mundo 1.21 ou posterior reconhecido.');
    const audit=await auditPacks(source,root),pack=fpsPackFiles(profile);
    if(audit.uncertain)fail('Packs ativos não verificáveis; instalação do BX FPS Boost recusada.');
    if(audit.packs.some(p=>p.id===fpsId)||audit.active.some(p=>p.id===fpsId))fail('BX FPS Boost já está presente. Use a cópia original para trocar o perfil.');
    const folder='resource_packs/bx-'+fpsId,ref='world_resource_packs.json';
    if([...original.keys()].some(p=>p===folder||p.startsWith(folder+'/')))fail('Pasta BX já existe.');
    // Avoid overriding a custom particle namespace or atlas; conservatively
    // reject active resource packs with any particle definitions or textures.
    for(const p of audit.packs.filter(p=>p.enabled&&p.kind==='resource')){
      if([...original.keys()].some(path=>path.startsWith(p.folder+'/')&&/(?:^|\/)(?:particles|particle)(?:\/|$)/i.test(path)))fail('Conflito possível com partículas do pack '+p.name+'. Use uma cópia sem esse conflito.');
    }
    let expanded=0;const files=new Map(),packed=new Map();
    for(const [path,e] of original){
      if(enc.encode(path).length>180||path.split('/').length>32)fail('Caminho acima do limite PS4.');
      expanded+=e.size;files.set(path,null);packed.set(path,e);
    }
    const current=original.get('db/CURRENT');if(!current||current.size>79)fail('CURRENT ausente ou inválido.');
    const manifest=dec.decode(await current.read()).trim();
    if(!/^MANIFEST-\d+$/.test(manifest)||!original.has('db/'+manifest))fail('Manifesto do banco ausente.');
    const refs=enc.encode(JSON.stringify([...audit.refs.resource,{pack_id:fpsId,version:pack.version}]));
    expanded+=refs.length-(original.get(ref)?.size||0);files.set(ref,refs);packed.delete(ref);
    for(const [path,data] of pack.files){files.set(folder+'/'+path,data);expanded+=data.length;}
    if(expanded>SAVE_PAYLOAD)fail('Cópia acima do limite de 944 MiB.');
    const bytes=zipStore(files,true,null,packed);
    if(bytes.size>LARGE_ZIP)fail('Cópia acima do limite de envio.');
    const out=await openMapFile(bytes),result=comparableEntries(out,'');
    for(const [path,e] of original){if(path===ref)continue;const x=result.get(path);if(!x||x.size!==e.size||x.crc!==e.crc)fail('Arquivo original inesperadamente alterado: '+path);}
    if(result.size!==original.size+(original.has(ref)?0:1)+pack.files.size)fail('Quantidade de arquivos inesperada.');
    for(const [path,data] of pack.files){const x=result.get(folder+'/'+path);if(!x||x.size!==data.length||crc32(await x.read())!==crc32(data))fail('Falha na verificação do pack BX.');}
    const verified=await auditPacks(out,'');
    if(verified.uncertain||!verified.packs.some(p=>p.id===fpsId&&p.enabled))fail('Referência do pack não confirmada.');
    onProgress('Pack verificado; banco e texturas originais preservados no índice.');
    return {bytes,profile,packId:fpsId,effects:pack.files.size-1,expanded,scope:'Apenas efeitos gráficos de fumaça; sem modificação de texturas, entidades, banco ou simulação. Compatibilidade e FPS no PS4 pendentes.'};
  }
  // All transformations are on an independent map copy, not the live save.
  const packUUID=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
  const packVersion=x=>Array.isArray(x)&&x.length===3&&x.every(n=>Number.isInteger(n)&&n>=0);
  const equalVersion=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function readManifest(bytes){
    if(!bytes||bytes.length>1048576)fail('Manifesto ausente ou acima de 1 MiB.');
    try{return JSON.parse(dec.decode(bytes).replace(/^\uFEFF/,''));}catch{fail('Manifesto JSON inválido.');}
  }
  function editWorld(files,edits={}){
    let raw=files.get('level.dat'),parsed=levelMeta(raw),changes=[];
    if(edits.name!==undefined&&edits.name!==''){
      const value=String(edits.name).trim(),bytes=enc.encode(value),tag=parsed.offsets.LevelName;
      if(!value||bytes.length>128||/[\u0000-\u001f\u007f]/.test(value))fail('Nome inválido (até 128 bytes UTF-8).');
      if(!tag||tag.type!==8)fail('LevelName não reconhecido; nome preservado.');
      const oldLength=view(raw).getUint16(tag.offset,true),next=new Uint8Array(raw.length-oldLength+bytes.length);
      next.set(raw.subarray(0,tag.offset));view(next).setUint16(tag.offset,bytes.length,true);
      next.set(bytes,tag.offset+2);next.set(raw.subarray(tag.offset+2+oldLength),tag.offset+2+bytes.length);
      view(next).setUint32(4,next.length-8,true);if(levelMeta(next).meta.LevelName!==value)fail('Falha ao validar o nome.');
      changes.push({field:'LevelName',before:parsed.meta.LevelName,after:value});raw=next;files.set('levelname.txt',bytes);
    }
    const fields={difficulty:['Difficulty',0,3],gameMode:['GameType',0,2],spawnX:['SpawnX',-30000000,30000000],spawnY:['SpawnY',-64,320],spawnZ:['SpawnZ',-30000000,30000000]};
    for(const [key,[name,min,max]] of Object.entries(fields)){
      if(edits[key]===undefined||edits[key]==='')continue;const value=Number(edits[key]);if(!Number.isInteger(value)||value<min||value>max)fail('Valor inválido: '+name);
      parsed=levelMeta(raw);const tag=parsed.offsets[name];if(!tag||tag.type!==3)fail('Campo NBT não reconhecido: '+name+'; nenhum mapa será salvo.');
      const next=new Uint8Array(raw);view(next).setInt32(tag.offset,value,true);if(levelMeta(next).meta[name]!==value)fail('Falha ao conferir '+name);
      changes.push({field:name,before:parsed.meta[name],after:value});raw=next;
    }
    const rules=['keepinventory','dodaylightcycle','doweathercycle','mobgriefing','domobspawning','showcoordinates'];
    for(const key of rules){const input=edits.rules?.[key];if(input===undefined||input==='')continue;if(![0,1,'0','1'].includes(input))fail('Regra inválida: '+key);const value=Number(input);parsed=levelMeta(raw);const tag=parsed.offsets[key];if(!tag||tag.type!==1||![0,1].includes(parsed.meta[key]))fail('Regra não reconhecida neste mapa: '+key);const next=new Uint8Array(raw);view(next).setInt8(tag.offset,value);if(levelMeta(next).meta[key]!==value)fail('Falha ao conferir '+key);changes.push({field:key,before:parsed.meta[key],after:value});raw=next;}
    files.set('level.dat',raw);return changes;
  }
  function archiveFromMap(files){
    return {entries:new Map([...files].map(([path,data])=>[path,{size:data.length,read:async()=>data}]))};
  }
  async function appendPacks(files,inputs,worldVersion){
    const additions=[],warnings=[];let budget=64*1048576,entries=0;
    const existing=await auditPacks(archiveFromMap(files),'');
    if(existing.uncertain||existing.active.some(r=>existing.packs.filter(p=>p.kind===r.kind&&p.id===r.id&&equalVersion(p.version,r.version)).length!==1))fail('O mapa possui complementos ativos não verificáveis; não é seguro anexar novos.');
    const all=new Map(existing.packs.map(p=>[p.id,p])),seenModules=new Set();
    const active=new Set(existing.active.map(r=>r.id)),added=new Set();
    async function process(input,depth=0){
      const z=openZip(input);budget-=z.total;if(budget<0)fail('Complementos acima do limite combinado de 64 MiB.');
      const paths=[...z.entries.keys()].filter(p=>!p.endsWith('/')&&!ignored(p));
      const manifests=paths.filter(p=>/(^|\/)manifest\.json$/.test(p));
      if(manifests.length>32)fail('Complementos demais em um arquivo.');
      if(!manifests.length){
        if(depth||!paths.length||!paths.every(p=>/\.(mcpack|zip)$/i.test(p)))fail('Nenhum manifesto de pacote encontrado.');
        for(const p of paths)await process(await z.entries.get(p).read(),depth+1);return;
      }
      const roots=manifests.map(p=>p.slice(0,-13));
      for(const p of paths)if(roots.filter(r=>p.startsWith(r)).length!==1)fail('Estrutura de pacote ambígua ou arquivo externo ao pacote.');
      for(let i=0;i<manifests.length;i++){
        const mp=manifests[i],prefix=roots[i],m=readManifest(await z.entries.get(mp).read()),h=m?.header,mods=m?.modules;
        if(!h||!packUUID(h.uuid)||!packVersion(h.version)||!Array.isArray(mods)||!mods.length||mods.some(q=>!packUUID(q?.uuid)||!packVersion(q?.version)))fail('UUID, versão ou módulo inválido em '+mp);
        const id=h.uuid.toLowerCase(),types=mods.map(q=>q.type),kind=types.every(t=>t==='resources')?'resource':types.every(t=>t==='data'||t==='script')&&types.includes('data')?'behavior':null;
        if(!kind)fail('Tipo de pacote não suportado em '+mp);
        if(types.includes('script'))fail('Pacote com scripts não é instalado automaticamente; requer teste específico no console.');
        if(all.has(id)||added.has(id)||active.has(id))fail('UUID já presente no mundo; nenhum pacote será sobrescrito: '+id);
        for(const mod of mods){const mid=mod.uuid.toLowerCase();if(mid===id||seenModules.has(mid))fail('UUID de módulo duplicado.');seenModules.add(mid);}
        if(h.min_engine_version!==undefined){if(!packVersion(h.min_engine_version))fail('Versão mínima do jogo inválida.');if(compare(h.min_engine_version,worldVersion)>0)warnings.push(String(h.name||id)+': exige versão '+h.min_engine_version.join('.')+'; confirme compatibilidade no PS4.');}
        if(m.dependencies!==undefined&&!Array.isArray(m.dependencies))fail('Dependências inválidas.');
        const dependencies=m.dependencies||[];for(const d of dependencies)if(!packUUID(d?.uuid)||!packVersion(d?.version))fail('Dependência de script ou formato não suportado.');
        const folder=(kind==='resource'?'resource_packs/':'behavior_packs/')+'bx-'+id;
        if([...files.keys()].some(p=>p===folder||p.startsWith(folder+'/')))fail('Pasta de destino já existe.');
        for(const p of paths.filter(p=>p.startsWith(prefix))){
          const rel=p.slice(prefix.length);if(!rel||rel==='sce_sys'||rel.startsWith('sce_sys/')||rel==='level.dat'||rel.startsWith('db/'))fail('Dados de save inesperados em complemento.');
          const dest=pathOK(folder+'/'+rel);
          if(enc.encode(dest).length>180||dest.split('/').length>32||files.has(dest)||++entries>4000)fail('Limite ou conflito de arquivos do complemento.');
          files.set(dest,await z.entries.get(p).read());
        }
        const pack={id,kind,version:h.version,name:String(h.name||id),dependencies,folder};additions.push(pack);all.set(id,pack);added.add(id);active.add(id);
      }
    }
    if(inputs.length>16)fail('Selecione até 16 arquivos de complementos.');
    for(const input of inputs)await process(input);
    for(const p of additions)for(const d of p.dependencies){const dep=all.get(d.uuid.toLowerCase());if(!dep||!active.has(dep.id)||!equalVersion(dep.version,d.version))fail('Dependência ativa ausente: '+d.uuid+' '+d.version.join('.'));}
    for(const kind of ['resource','behavior']){
      const extra=additions.filter(p=>p.kind===kind);if(!extra.length)continue;
      const file='world_'+kind+'_packs.json',refs=existing.refs[kind]||[];
      files.set(file,enc.encode(JSON.stringify([...refs,...extra.map(p=>({pack_id:p.id,version:p.version}))])));
    }
    return {additions,warnings};
  }
  function reorderResource(audit,id,direction){
    if(!['up','down'].includes(direction)||!audit.isolationCandidates.includes(id))fail('Pacote não elegível para alterar a ordem.');
    const refs=audit.refs.resource.slice(),at=refs.findIndex(r=>String(r.pack_id).toLowerCase()===id),target=at+(direction==='up'?-1:1);
    if(target<0||target>=refs.length)fail('Pacote já está no limite da ordem.');
    const other=String(refs[target].pack_id).toLowerCase();
    if(!audit.isolationCandidates.includes(other))fail('Não é seguro mover sobre um pacote com dependências ou dados não reconhecidos.');
    [refs[at],refs[target]]=[refs[target],refs[at]];return refs;
  }
  async function inspectRecovery(input,onProgress=()=>{}){
    const zip=openZip(input),root=recoverableRoot(zip),results=[];let count=0,bytes=0,bad=0;
    if(!zip.entries.has(root+'level.dat')){bad++;results.push({file:'level.dat',status:'invalid',reason:'Ausente; procure level.dat_old válido antes de criar uma cópia.'});}
    for(const [path,entry] of zip.entries){
      if(!path.startsWith(root)||path.endsWith('/')||ignored(path))continue;
      const rel=path.slice(root.length);count++;bytes+=entry.size;
      try{
        const data=await entry.read();
        if(rel==='level.dat'||rel==='level.dat_old'){const m=levelMeta(data);version(m.meta);results.push({file:rel,status:'valid-metadata'});}
        else if(/^db\/.*\.(ldb|sst)$/.test(rel)){const info=checkTable(data);if(!info.ok){bad++;if(results.length<100)results.push({file:rel,status:'suspect',reason:info.reason});}}
      }catch(e){bad++;if(results.length<100)results.push({file:rel,status:'invalid',reason:e.message});}
      if(count%64===0)onProgress('Analisando '+count+' arquivos…');
    }
    const curr=zip.entries.get(root+'db/CURRENT');
    try{if(!curr)throw Error('CURRENT ausente');const m=dec.decode(await curr.read()).trim();if(!/^MANIFEST-\d+$/.test(m)||!zip.entries.has(root+'db/'+m))throw Error('Manifesto ausente ou inválido');}
    catch(e){bad++;results.push({file:'db/CURRENT',status:'invalid',reason:e.message});}
    return {count,bytes,bad,results,scope:'CRC ZIP, metadados e blocos de índice LevelDB. Não verifica registros internos de chunks ou jogadores.'};
  }
  async function advancedAudit(input,onProgress=()=>{}){
    const zip=openZip(input),root=recoverableRoot(zip),audit=await auditPacks(zip,root),enabled=new Set(audit.packs.filter(p=>p.enabled&&p.kind==='resource').map(p=>p.folder));
    const seen=new Map(),duplicates=[],sizes=[],count={textures:0,duplicates:0,bytes:0,particles:0,animations:0,scriptPacks:0};let checked=0,limited=false;
    for(const p of audit.packs)if(p.modules.includes('script')||p.dependencies.some(d=>d?.module_name))count.scriptPacks++;
    for(const [path,entry] of zip.entries){
      if(!path.startsWith(root))continue;const rel=path.slice(root.length),folder=/^resource_packs\/[^/]+/.exec(rel)?.[0];if(!enabled.has(folder))continue;
      if(/\/particles\/.+\.json$/i.test(rel))count.particles++;
      if(/\/(?:animations|animation_controllers)\/.+\.json$/i.test(rel))count.animations++;
      if(!/\/textures\/.+\.png$/i.test(rel))continue;
      if(checked>=1000||count.bytes+entry.size>64*1048576){limited=true;continue;}
      checked++;count.bytes+=entry.size;const data=await entry.read(),tex=textureHeader(data);if(!tex)continue;count.textures++;
      if(tex.rgbaBytes>=4*1048576){sizes.push({path:rel,width:tex.width,height:tex.height,rgbaBytes:tex.rgbaBytes});sizes.sort((a,b)=>b.rgbaBytes-a.rgbaBytes);if(sizes.length>20)sizes.pop();}
      const key=entry.size+':'+crc32(data),previous=seen.get(key);if(previous){const other=await previous.entry.read();if(other.length===data.length&&other.every((v,i)=>v===data[i])){count.duplicates++;if(duplicates.length<30)duplicates.push({first:previous.rel,second:rel,bytes:data.length});}}else seen.set(key,{entry,rel});
      if(checked%64===0)onProgress('Analisando '+checked+' texturas…');
    }
    const suggestions=[];if(audit.candidates.length)suggestions.push('Teste uma cópia sem shaders de céu legados.');if(sizes.length)suggestions.push('Revise as texturas maiores; não redimensione atlas, animações ou cubemaps automaticamente.');if(count.duplicates)suggestions.push('Texturas idênticas detectadas: preserve caminhos e referências até testar.');if(count.scriptPacks)suggestions.push('Pacotes com Script API exigem validação no console.');if(audit.uncertain)suggestions.push('Complete os manifestos e dependências antes de modificar pacotes.');
    return {count,duplicates,largest:sizes,limited,suggestions,textureReferences:audit.textureReferences,scope:'Pacotes gráficos incorporados e ativos, até 1000 PNGs e 64 MiB examinados. Sem medir FPS, entidades ou chunks.'};
  }
  function worldSearch(models,query){
    const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const q=norm(query).trim();return models.filter(m=>!q||norm(m.name).includes(q)||norm(m.saveId||m.id).includes(q));
  }
  async function prepareCopy(input,options={},onProgress=()=>{}){
    const source=openZip(input),root=options.recoverMetadata?recoverableRoot(source):worldRoot(source),key=root+'level.dat';
    if(options.removePacks&&(options.isolatePack||options.enablePack||options.reorderPack||options.upgradePack||options.repairTextureCase||options.optimizeTextures||options.addons?.length))fail('Para remover todos os packs, desative as alterações individuais de pacotes.');
    const {world,removedPackEntries}=selectWorldPacks(source,root,options.removePacks),entry=world.entries.get(key);
    let wm,recovery=false;try{if(!entry)fail('level.dat ausente.');wm=levelMeta(await entry.read());version(wm.meta);}catch(e){
      if(!options.recoverMetadata)throw e;const old=world.entries.get(root+'level.dat_old');
      if(!old)fail('Não existe level.dat_old válido para tentar recuperação.');
      const data=await old.read();wm=levelMeta(data);version(wm.meta);
      world.entries.set(key,{size:data.length,read:async()=>data});recovery=true;
    }
    const v=version(wm.meta);
    const {files,warnings,stats}=await scanWorld(world,root,wm,onProgress,{},true);
    if(removedPackEntries!==null)warnings.push(packRemovalNotice(removedPackEntries));
    if(recovery)warnings.push('Recuperação experimental: level.dat_old utilizado; pode restaurar configurações antigas. O banco não foi modificado.');
    const changes=editWorld(files,options.edits||{});
    const profile=performanceProfile(options.performanceProfile);
    let optimization=null;
    if(profile!=='original'){
      if(options.isolatePack||options.enablePack)fail('Use a otimização em uma cópia separada da alteração individual de pacotes.');
      const prior=await auditPacks(archiveFromMap(files),''),perf=performanceReport(stats,prior,wm),ids=new Set(['simulation-only','simulation-pro'].includes(profile)?[]:prior.candidates);
      if(profile==='performance')for(const id of perf.heavyCandidates)ids.add(id);
      if(ids.size)files.set('world_resource_packs.json',enc.encode(JSON.stringify(prior.refs.resource.filter(r=>!ids.has(String(r.pack_id).toLowerCase())))));
      optimization={profile,disabled:prior.packs.filter(p=>ids.has(p.id)).map(p=>p.name)};
      tuneSimulation(files,profile,optimization,warnings);
      if(optimization.disabled.length)warnings.push('Pacotes isolados na cópia otimizada: '+optimization.disabled.join(', '));
    }
    const upgrade=options.upgradePack?await upgradeResourcePack(files,options.upgradePack,v):null;
    const textureFixes=options.repairTextureCase?await repairTextureCase(files):[];
    const addon=options.addons?.length?await appendPacks(files,options.addons,v):{additions:[],warnings:[]};
    warnings.push(...addon.warnings);
    const audit=await auditPacks(archiveFromMap(files),'');
    let isolated=null;
    if(options.isolatePack){
      const id=String(options.isolatePack).toLowerCase();
      if(!audit.isolationCandidates.includes(id))fail('Pacote não elegível para isolamento: dependências ou manifestos não verificáveis.');
      const pack=audit.packs.find(p=>p.id===id),before=audit.refs.resource,after=before.filter(r=>String(r.pack_id).toLowerCase()!==id);
      if(before.length-after.length!==1)fail('Referência duplicada; isolamento cancelado.');
      files.set('world_resource_packs.json',enc.encode(JSON.stringify(after)));isolated={id,name:pack.name};
      warnings.push('Pacote '+pack.name+' desativado apenas na cópia. Arquivos preservados; efeitos visuais podem mudar.');
    }
    let activated=null;
    if(options.enablePack){if(options.isolatePack)fail('Escolha apenas uma alteração individual por cópia.');const id=String(options.enablePack).toLowerCase();if(!audit.activationCandidates.includes(id))fail('Pacote não elegível para ativação segura.');const p=audit.packs.find(p=>p.id===id);files.set('world_resource_packs.json',enc.encode(JSON.stringify([...audit.refs.resource,{pack_id:id,version:p.version}])));activated={id,name:p.name};warnings.push('Pacote '+p.name+' ativado na cópia; teste a compatibilidade no PS4.');}
    let reordered=null;
    if(options.reorderPack){if(options.enablePack||options.isolatePack||profile!=='original')fail('Use a alteração de ordem em uma cópia separada.');const id=String(options.reorderPack.id).toLowerCase(),direction=options.reorderPack.direction;files.set('world_resource_packs.json',enc.encode(JSON.stringify(reorderResource(audit,id,direction))));reordered={id,direction};}
    const textures=options.optimizeTextures?await optimizeItemTextures(files,options.resizeTexture,onProgress):null;
    const bytes=zipStore(files,true);
    if(bytes.size>FILE_LIMIT)fail('A cópia ultrapassa 256 MiB no formato atual; não poderá ser importada por esta versão.');
    return {bytes,changes,recovery,isolated,activated,reordered,optimization,textures,upgrade,textureFixes,addons:addon.additions,removedPackEntries,warnings:[...new Set([...warnings,...audit.issues])],name:String(levelMeta(files.get('level.dat')).meta.LevelName||'Mundo sem nome')};
  }
  function packageSave(result) {
    const files=new Map();const prefix=result.prefix||result.saveId+'/';for(const [rel,data] of result.files)files.set(prefix+rel,data);
    const report={tool:'BX World Bridge',version:'5.0.0-candidate',status:'experimental — sem teste em console',titleId:'CUSA00265',targetPackageVersion:'03.43 (informada pelo usuário; não verificável pelo save)',worldName:result.name,worldVersion:result.worldVersion,templateVersion:result.ps4Version,saveId:result.saveId,outputPath:prefix,warnings:result.warnings,identity:'Mantida integralmente do modelo. Importar substituirá o mundo vazio usado como modelo.',database:'Arquivos copiados sem modificar o LevelDB; CRC32 e assinaturas de tabelas verificados. Não é uma validação completa de chunks.',encryption:'Saída descriptografada. Criptografia e reassinatura ficam a cargo do Apollo.',automation:'Preparação local; não acessa o PS4, PSN ou Realms.'};
    return {bytes:zipStore(files),report};
  }
  async function exportWorld(input) {
    const zip=openZip(input),root=worldRoot(zip),files=new Map();
    levelMeta(await zip.entries.get(root+'level.dat').read());
    for(const [path,entry] of zip.entries){
      if(!path.startsWith(root)||path.endsWith('/')||ignored(path))continue;
      const rel=path.slice(root.length);
      if(rel==='sce_sys'||rel.startsWith('sce_sys/'))continue;
      files.set(rel,await entry.read());
    }
    return zipStore(files);
  }

  // Experimental immutable SST inspection. It deliberately does NOT claim a live
  // database snapshot: obsolete tables and records in WALs may differ.
  const hexKey=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
  function varNum(b,pos,end=b.length){
    let n=0,m=1;for(let i=0;i<8&&pos.p<end;i++){const v=b[pos.p++];n+=(v&127)*m;if(!Number.isSafeInteger(n))fail('Varint LevelDB fora do limite.');if(!(v&128))return n;m*=128;}fail('Varint LevelDB incompleto.');
  }
  function tableHandle(b,pos,end=b.length){return {offset:varNum(b,pos,end),size:varNum(b,pos,end)};}
  async function readLevelBlock(table,h,limit){
    const end=table.length-48;
    if(h.offset<0||h.size<0||h.size>16*1048576||h.offset+h.size+5>end)fail('Bloco LevelDB fora dos limites.');
    const at=h.offset+h.size,kind=table[at],crc=crc32c(table.subarray(h.offset,at+1)),masked=(((crc>>>15)|(crc<<17))+0xa282ead8)>>>0;
    if(view(table).getUint32(at+1,true)!==masked)fail('CRC32C de bloco LevelDB inválido.');
    const data=table.subarray(h.offset,at);if(kind===0)return data;
    if(kind!==2&&kind!==4)fail('Compressão LevelDB não suportada: '+kind);
    if(typeof DecompressionStream==='undefined')fail('Descompressão indisponível.');
    const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream(kind===2?'deflate':'deflate-raw')).getReader();
    let size=0;const chunks=[];
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit||size>16*1048576)fail('Bloco LevelDB descompactado acima do limite.');chunks.push(value);}}catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
    const out=new Uint8Array(size);let p=0;for(const c of chunks){out.set(c,p);p+=c.length;}return out;
  }
  function* levelEntries(b){
    if(b.length<4)fail('Bloco LevelDB pequeno.');
    const d=view(b),n=d.getUint32(b.length-4,true);if(!n||n>(b.length-4)/4)fail('Reinícios LevelDB inválidos.');
    const end=b.length-4-n*4;let prev=-1;for(let i=0;i<n;i++){const v=d.getUint32(end+i*4,true);if((i===0&&v!==0)||v<=prev||v>end||(v===end&&end!==0))fail('Reinício LevelDB inválido.');prev=v;}
    const p={p:0};let key=new Uint8Array(0),count=0;
    while(p.p<end){if(++count>200000)fail('Entradas demais no bloco.');
      const shared=varNum(b,p,end),suffix=varNum(b,p,end),size=varNum(b,p,end);
      if(shared>key.length||shared+suffix>65536||suffix+size>end-p.p)fail('Entrada LevelDB inválida.');
      const next=new Uint8Array(shared+suffix);next.set(key.subarray(0,shared));next.set(b.subarray(p.p,p.p+suffix),shared);p.p+=suffix;
      const value=b.subarray(p.p,p.p+size);p.p+=size;key=next;yield {key,value};
    }
  }
  async function* tableRecords(raw,budget){
    const b=u8(raw),f=b.length-48;if(f<0||hexKey(b.subarray(b.length-8))!=='57fb808b247547db')fail('Rodapé LevelDB inválido.');
    const p={p:f};tableHandle(b,p,f+40);const idx=tableHandle(b,p,f+40);
    const index=await readLevelBlock(b,idx,budget.bytes);budget.bytes-=index.length;if(budget.bytes<0)fail('Limite de análise atingido.');
    for(const entry of levelEntries(index)){
      if(--budget.blocks<0)fail('Limite de blocos atingido.');
      const q={p:0},h=tableHandle(entry.value,q);if(q.p!==entry.value.length)fail('Índice LevelDB inválido.');
      const block=await readLevelBlock(b,h,budget.bytes);budget.bytes-=block.length;if(budget.bytes<0)fail('Limite de análise atingido.');
      for(const rec of levelEntries(block)){
        if(rec.key.length<8)fail('Chave interna LevelDB inválida.');
        const trailer=view(rec.key),at=rec.key.length-8,type=rec.key[at],seq=trailer.getUint32(at+4,true)*16777216+(trailer.getUint32(at,true)>>>8);
        if(!Number.isSafeInteger(seq)||![0,1].includes(type))fail('Sequência/tipo LevelDB não reconhecido.');
        yield {key:rec.key.subarray(0,at),value:rec.value,seq,type};
      }
    }
  }
  function parsePlayerNBT(raw){
    const b=u8(raw);if(b.length>2*1048576)fail('NBT acima de 2 MiB.');const d=view(b);let p=0,budget=80000;
    function read(k,n){if(p+n>b.length)fail('NBT truncado.');const v=d[k](p,true);p+=n;return v;}
    function str(){const n=read('getUint16',2);if(p+n>b.length)fail('Texto NBT truncado.');const v=dec.decode(b.subarray(p,p+n));p+=n;return v;}
    function count(){const n=read('getInt32',4);if(n<0||n>100000)fail('Lista NBT excessiva.');return n;}
    function tag(type,depth){
      if(depth>48||--budget<0)fail('NBT complexo demais.');const offset=p;let value=null;
      switch(type){
        case 1:value=read('getInt8',1);break;case 2:value=read('getInt16',2);break;case 3:value=read('getInt32',4);break;
        case 4:read('getUint32',4);read('getUint32',4);break;case 5:value=read('getFloat32',4);break;case 6:value=read('getFloat64',8);break;
        case 7:case 11:case 12:{const n=count(),bytes=n*(type===7?1:type===11?4:8);if(p+bytes>b.length)fail('Array NBT truncado.');p+=bytes;break;}
        case 8:value=str();break;
        case 9:{const sub=read('getUint8',1),n=count();if(n&&(!sub||sub>12))fail('Tipo de lista NBT inválido.');value=[];for(let i=0;i<n;i++)value.push(tag(sub,depth+1));break;}
        case 10:{value=Object.create(null);for(;;){const sub=read('getUint8',1);if(!sub)break;const name=str();if(Object.hasOwn(value,name))fail('Nome NBT repetido.');value[name]=tag(sub,depth+1);}break;}
        default:fail('Tipo NBT não reconhecido: '+type);
      }
      return {type,offset,end:p,value};
    }
    if(read('getUint8',1)!==10)fail('Registro não é NBT composto.');str();const root=tag(10,0);if(p!==b.length)fail('Bytes extras no NBT.');return root.value;
  }
  function playerSummary(raw){
    const r=parsePlayerNBT(raw),get=(k)=>r[k]?.value,items={};
    for(const k of ['Inventory','Armor','EnderChestInventory','Offhand','Mainhand']){
      if(r[k]?.type!==9)continue;
      items[k]=r[k].value.slice(0,100).map((item,i)=>({index:i,slot:item.value?.Slot?.value??i,name:item.value?.Name?.value??'(sem nome)',count:item.value?.Count?.value??null,damage:item.value?.tag?.value?.Damage?.value??null,enchantments:(item.value?.tag?.value?.ench?.value||[]).slice(0,32).map((e,j)=>({index:j,id:e.value?.id?.value??null,level:e.value?.lvl?.value??null}))}));
    }
    return {name:get('identifier')||get('CustomName')||'',position:r.Pos?.type===9?r.Pos.value.map(t=>t.value):null,dimension:get('DimensionId')??get('Dimension')??null,level:get('PlayerLevel')??null,experienceProgress:get('PlayerLevelProgress')??null,health:playerAttribute(r,'minecraft:health')?.Current?.value??null,hunger:playerAttribute(r,'minecraft:player.hunger')?.Current?.value??null,items};
  }

  // Conservative initial catalogue: simple stackable vanilla items, not a complete
  // registry or a guarantee of support by a particular console build.
  const plainItems=Object.freeze('apple bread carrot potato beetroot cooked_beef cooked_chicken cooked_porkchop cooked_mutton cooked_rabbit wheat wheat_seeds beetroot_seeds pumpkin_seeds melon_seeds sugar paper book stick coal charcoal iron_ingot gold_ingot copper_ingot netherite_ingot diamond emerald lapis_lazuli redstone quartz amethyst_shard iron_nugget gold_nugget feather leather string bone flint clay_ball brick glowstone_dust glass_bottle egg snowball ender_pearl slime_ball honeycomb rabbit_hide rabbit_foot prismarine_shard prismarine_crystals nautilus_shell echo_shard melon_slice sweet_berries glow_berries dried_kelp cookie pumpkin_pie baked_potato poisonous_potato golden_carrot golden_apple enchanted_golden_apple cocoa_beans fermented_spider_eye spider_eye gunpowder blaze_powder blaze_rod magma_cream ghast_tear nether_wart nether_star phantom_membrane shulker_shell turtle_scute ink_sac glow_ink_sac black_dye blue_dye brown_dye cyan_dye gray_dye green_dye light_blue_dye light_gray_dye lime_dye magenta_dye orange_dye pink_dye purple_dye red_dye white_dye yellow_dye'.split(' ').map(n=>Object.freeze({id:'minecraft:'+n,max:['egg','snowball','ender_pearl'].includes(n)?16:64})));
  const plainItemIndex=new Map(plainItems.map(x=>[x.id,x]));
  // Saved structure templates only; not arbitrary chunk/region extraction.
  async function savedStructures(input,onProgress=()=>{}){
    const zip=openZip(input),root=worldRoot(zip),db=await resolveDatabase(zip,root),budget={bytes:256*1048576,blocks:50000},found=new Map();let total=0,records=0,walBytes=0;
    function take(rec){
      if(++records>2000000)fail('Limite de registros atingido.');
      if(rec.key.length<18||rec.key.length>240)return;
      let key;try{key=dec.decode(rec.key);}catch{return;}
      if(!/^structuretemplate_[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(key)||key.includes('..'))return;
      const prior=found.get(key);if(prior&&prior.seq===rec.seq){if(prior.type!==rec.type||(rec.type&&(!prior.raw||prior.raw.length!==rec.value.length||!prior.raw.every((x,i)=>x===rec.value[i]))))fail('Estruturas conflitantes na mesma sequência.');return;}
      if(prior&&prior.seq>rec.seq)return;
      const size=rec.type?rec.value.length:0;total+=size-(prior?.raw?.length||0);
      if(size>2*1048576||total>16*1048576||(!prior&&found.size>=64))fail('Estruturas acima do limite de exportação.');
      found.set(key,{seq:rec.seq,type:rec.type,raw:rec.type?new Uint8Array(rec.value):null});
    }
    if(db.tables.length>512||db.logs.length>128)fail('Banco acima do limite de leitura.');
    let n=0;for(const {e} of db.tables){for await(const rec of tableRecords(await e.read(),budget))take(rec);if(++n%8===0)onProgress('Estruturas: '+n+' tabelas examinadas.');}
    for(const {e} of db.logs){walBytes+=e.size;if(walBytes>64*1048576)fail('WAL acima do limite.');for(const b of journalRecords(await e.read()))for(const r of batchRecords(b))take(r);}
    const out=[];
    for(const [key,r] of found){if(r.type!==1||!r.raw)continue;try{const nbt=parsePlayerNBT(r.raw);if(nbt.format_version?.type!==3||nbt.size?.type!==9||nbt.structure?.type!==10)continue;const dims=nbt.size.value.map(t=>t.value);if(dims.length!==3||dims.some(x=>!Number.isInteger(x)||x<1||x>256))continue;out.push({key,dimensions:dims,raw:r.raw});}catch{}}
    return out;
  }
  function itemCatalog(query=''){
    const q=String(query).trim().toLowerCase().replace(/ /g,'_');return plainItems.filter(x=>x.id.includes(q));
  }
  function safeItemNode(item){
    if(item?.type!==10)return null;const v=item.value,known=['Slot','Name','Count','Damage','WasPickedUp'];
    if(Object.keys(v).some(k=>!known.includes(k))||v.Slot?.type!==1||v.Name?.type!==8||v.Count?.type!==1||!plainItemIndex.has(v.Name.value))return null;
    if(v.Damage&&(v.Damage.type!==2||v.Damage.value!==0))return null;
    if(v.WasPickedUp&&(v.WasPickedUp.type!==1||![0,1].includes(v.WasPickedUp.value)))return null;
    const info=plainItemIndex.get(v.Name.value);if(v.Count.value<1||v.Count.value>info.max)return null;
    return {id:info.id,count:v.Count.value};
  }
  function plainInventory(raw,listName){
    if(!['Inventory','EnderChestInventory'].includes(listName))fail('Lista não suportada para transferência.');
    const list=parsePlayerNBT(raw)[listName];if(list?.type!==9||list.value.length>100)fail('Inventário de origem não reconhecido.');
    const items=[];let skipped=0;
    for(const item of list.value){const v=safeItemNode(item);if(v)items.push(v);else if(item.value?.Count?.value!==0)skipped++;}
    return {items,skipped};
  }
  async function inventoryDonor(input,destination,listName,onProgress=()=>{}){
    const src=await scanCurrent(input,onProgress,'~local_player'),target=openZip(destination),root=worldRoot(target);
    if(src.limited||!src.players[0])fail('Jogador local de origem não confirmado.');
    const v1=version(levelMeta(await src.zip.entries.get(src.root+'level.dat').read()).meta),v2=version(levelMeta(await target.entries.get(root+'level.dat').read()).meta);
    if(compare(v1,v2)!==0)fail('A transferência experimental exige mundos com a mesma versão Bedrock.');
    return plainInventory(src.players[0].raw,listName);
  }
  function makePlainItem(id,count,slot){
    const info=plainItemIndex.get(id);
    if(!info||!Number.isInteger(count)||count<1||count>info.max||!Number.isInteger(slot)||slot<0||slot>35)fail('Item, quantidade ou slot não autorizado no catálogo inicial.');
    const str=s=>{const data=enc.encode(s),h=new Uint8Array(2);view(h).setUint16(0,data.length,true);return concatBytes([h,data]);};
    const byte=(name,n)=>concatBytes([Uint8Array.of(1),str(name),Uint8Array.of(n)]);
    const string=(name,value)=>concatBytes([Uint8Array.of(8),str(name),str(value)]);
    return concatBytes([byte('Slot',slot),byte('Count',count),string('Name',id),Uint8Array.of(2),str('Damage'),Uint8Array.of(0,0),byte('WasPickedUp',0),Uint8Array.of(0)]);
  }
  function insertPlainItems(raw,listName,items,destination){
    const b=new Uint8Array(u8(raw)),r=parsePlayerNBT(b),list=r[listName];
    if(!['Inventory','EnderChestInventory'].includes(listName)||list?.type!==9||(![0,10].includes(b[list.offset]))||(b[list.offset]===0&&list.value.length))fail('Lista de destino não reconhecida.');
    const limit=listName==='Inventory'?36:27,slots=list.value.map(t=>t.value?.Slot);
    if(slots.some(t=>!t||t.type!==1||t.value<0||t.value>=limit)||new Set(slots.map(t=>t.value)).size!==slots.length)fail('Slots de destino inválidos ou duplicados.');
    if(!Array.isArray(items)||!items.length||items.length>limit)fail('Selecione itens válidos.');
    const occupied=new Set(slots.map(t=>t.value)),free=Array.from({length:limit},(_,i)=>i).filter(i=>!occupied.has(i));
    if(destination!==undefined){if(items.length!==1||!free.includes(destination))fail('O slot de destino precisa estar livre e ausente.');free.splice(0,free.length,destination);}
    if(free.length<items.length)fail('Não há slots livres suficientes; nenhum item foi inserido.');
    const inserts=items.map((x,i)=>makePlainItem(x.id,x.count,free[i]));
    const out=concatBytes([b.subarray(0,list.end),...inserts,b.subarray(list.end)]);
    out[list.offset]=10;view(out).setInt32(list.offset+1,list.value.length+items.length,true);parsePlayerNBT(out);return out;
  }

  function editPlayerRecord(raw,edits){
    const b=new Uint8Array(u8(raw)),r=parsePlayerNBT(b),d=view(b);
    function write(t,value,types,min,max){
      if(!t||!types.includes(t.type)||!Number.isFinite(value)||value<min||value>max||([1,2,3].includes(t.type)&&!Number.isInteger(value)))fail('Campo NBT ausente, tipo ou valor inválido.');
      if(t.type===1)d.setInt8(t.offset,value);else if(t.type===2)d.setInt16(t.offset,value,true);else if(t.type===3)d.setInt32(t.offset,value,true);else if(t.type===5)d.setFloat32(t.offset,value,true);else d.setFloat64(t.offset,value,true);
    }
    for(const [field,name] of [['health','minecraft:health'],['hunger','minecraft:player.hunger']])if(edits[field]!==undefined){const attr=playerAttribute(r,name),max=attr?.Max?.value;if(!attr||!Number.isFinite(max)||max<=0||max>1024)fail('Atributo de jogador não reconhecido: '+field);write(attr.Current,edits[field],[5,6],0,max);}
    if(edits.level!==undefined)write(r.PlayerLevel,edits.level,[3],0,10000);
    if(edits.progress!==undefined)write(r.PlayerLevelProgress,edits.progress,[5,6],0,1);
    if(edits.position!==undefined){if(!Array.isArray(edits.position)||edits.position.length!==3||r.Pos?.type!==9||r.Pos.value.length!==3)fail('Posição NBT não reconhecida.');edits.position.forEach((v,i)=>write(r.Pos.value[i],v,[5,6],i===1?-2048:-30000000,i===1?2048:30000000));}
    if(edits.item!==undefined){const e=edits.item;if(!['Inventory','Armor','EnderChestInventory','Offhand','Mainhand'].includes(e.list)||!Number.isInteger(e.index)||e.index<0)fail('Lista ou índice de item inválido.');const it=r[e.list]?.value?.[e.index]?.value;if(!it)fail('Item não encontrado.');
      if(e.count!==undefined)write(it.Count,e.count,[1,2,3],1,64);
      if(e.enchantment!==undefined){const n=e.enchantment;if(!Number.isInteger(n.index)||n.index<0)fail('Índice de encantamento inválido.');write(it.tag?.value?.ench?.value?.[n.index]?.value?.lvl,n.level,[2,3],1,255);}
    }
    let output=b;
    if(edits.item?.damage!==undefined){
      const item=r[edits.item.list]?.value?.[edits.item.index]?.value;
      write(item?.tag?.value?.Damage,edits.item.damage,[3],0,2147483647);
    }
    if(edits.item?.action&&edits.item.action!=='edit'){
      const e=edits.item, list=r[e.list],node=list?.value?.[e.index];
      if(!['Inventory','EnderChestInventory'].includes(e.list)||list?.type!==9||b[list.offset]!==10||!node||node.type!==10)fail('Operação estrutural disponível somente em Inventory ou EnderChestInventory reconhecidos.');
      if(e.count!==undefined||e.damage!==undefined||e.enchantment!==undefined)fail('Faça alterações de quantidade ou encantamento em uma edição separada.');
      const limit=e.list==='Inventory'?36:27;
      const slots=list.value.map(t=>t.value?.Slot);
      if(slots.some(t=>!t||t.type!==1||!Number.isInteger(t.value)||t.value<0||t.value>=limit)||new Set(slots.map(t=>t.value)).size!==slots.length)fail('Slots desconhecidos ou duplicados; operação recusada.');
      const it=node.value;
      if(it.Name?.type!==8||!/^minecraft:[a-z0-9_]+$/.test(it.Name.value)||it.Name.value==='minecraft:air'||it.Count?.type!==1||it.Count.value<=0)fail('Selecione um item preenchido do Minecraft.');
      const slot=it.Slot.value;
      if(e.action==='move'){
        if(!Number.isInteger(e.destination)||e.destination<0||e.destination>=limit||e.destination===slot)fail('Slot de destino inválido.');
        const other=slots.find(t=>t.value===e.destination);
        d.setInt8(it.Slot.offset,e.destination);if(other)d.setInt8(other.offset,slot);
      }else if(e.action==='remove'){
        output=concatBytes([b.subarray(0,node.offset),b.subarray(node.end)]);
        view(output).setInt32(list.offset+1,list.value.length-1,true);
      }else if(e.action==='clone'){
        if(!Number.isInteger(e.destination)||e.destination<0||e.destination>=limit||slots.some(t=>t.value===e.destination))fail('Duplicação exige um slot ausente e livre.');
        if(Object.keys(it).some(k=>!['Name','Count','Slot','Damage','WasPickedUp'].includes(k))||list.value.length>=limit)fail('Duplicação limitada a itens simples, sem dados adicionais.');
        const clone=new Uint8Array(b.subarray(node.offset,node.end));
        view(clone).setInt8(it.Slot.offset-node.offset,e.destination);
        output=concatBytes([b.subarray(0,list.end),clone,b.subarray(list.end)]);
        view(output).setInt32(list.offset+1,list.value.length+1,true);
      }else fail('Operação de inventário desconhecida.');
    }
    if(edits.insert!==undefined){const e=edits.insert;if(edits.item!==undefined)fail('Faça a inserção em uma operação separada.');output=insertPlainItems(output,e.list,e.items,e.destination);}
    parsePlayerNBT(output);return output;
  }
  async function inspectLevelRecords(input,onProgress=()=>{}){
    const zip=openZip(input),root=recoverableRoot(zip),budget={bytes:256*1048576,blocks:50000},warnings=[],players=new Map(),entities=new Map(),chunks=new Map(),files=[...zip.entries].filter(([p])=>p.startsWith(root+'db/')&&/\/[0-9]+\.(ldb|sst)$/.test(p)).sort(([a],[b])=>b.localeCompare(a,undefined,{numeric:true}));
    let tables=0,records=0,limited=false,retained=0;
    function add(map,id,rec,max,keepValue=true){
      const prior=map.get(id);if(prior&&prior.seq>=rec.seq)return;if(!prior&&map.size>=max){limited=true;return;}
      if(keepValue&&rec.type&&rec.value.length>2*1048576){limited=true;return;}const size=keepValue&&rec.type?rec.value.length:0;
      if(retained-(prior?.raw?.length||0)+size>16*1048576){limited=true;return;}
      retained+=size-(prior?.raw?.length||0);map.set(id,{seq:rec.seq,type:rec.type,raw:keepValue&&rec.type?new Uint8Array(rec.value):null});
    }
    for(const [path,e] of files){if(tables>=512||budget.bytes<=0||budget.blocks<=0||records>=1500000){limited=true;break;}tables++;
      try{for await(const rec of tableRecords(await e.read(),budget)){
        if(++records>1500000){limited=true;break;}const k=rec.key;const head=new TextDecoder().decode(k.subarray(0,Math.min(k.length,80)));
        if(head==='~local_player'||head.startsWith('player_')||head.startsWith('legacy_console_player_'))add(players,head,rec,64);
        else if(k.length===19&&head.startsWith('actorprefix'))add(entities,hexKey(k),rec,8192);
        else if((k.length===10||k.length===14)&&k[k.length-2]===47){const d=view(k),x=d.getInt32(0,true),z=d.getInt32(4,true),dim=k.length===14?d.getInt32(8,true):0;if(Math.abs(x)<=1875000&&Math.abs(z)<=1875000&&dim>=0&&dim<=1024)add(chunks,[dim,x,z,k[k.length-1]].join(','),rec,100000,false);}
      }}catch(err){if(warnings.length<30)warnings.push(path.slice(root.length)+': '+err.message);limited=true;}
      if(tables%8===0)onProgress('Lendo tabelas LevelDB: '+tables+' / '+files.length+'…');
    }
    const visible=(map,kind)=>[...map].filter(([,r])=>r.type===1&&r.raw).flatMap(([id,r])=>{try{return [{id,sequence:r.seq,summary:playerSummary(r.raw),raw:r.raw}];}catch(e){if(warnings.length<30)warnings.push(kind+' '+id+': '+e.message);return [];}});
    const coverage=new Map();
    for(const [key,r] of chunks)if(r.type===1){const [dim,x,z]=key.split(',').map(Number),id=[dim,x,z].join(',');if(!coverage.has(id))coverage.set(id,{dim,x,z});}
    return {players:visible(players,'Jogador'),entities:visible(entities,'Entidade'),chunks:[...coverage.values()],tables,records,limited,warnings,scope:'Amostra de registros SST, não estado atual: MANIFEST e WAL não são reconciliados; registros obsoletos podem aparecer. Nenhuma alteração no banco.'};
  }
  function chunkGrid(chunks,dim,center=null,radius=12){
    const points=chunks.filter(p=>p.dim===dim);if(!points.length)return {grid:'Nenhum subchunk observado.',count:0};
    const first=center&&center.length===2?{x:center[0],z:center[1]}:points[0],set=new Set(points.map(p=>p.x+','+p.z)),lines=[];radius=Math.max(4,Math.min(32,Math.round(radius)));
    for(let z=first.z-radius;z<=first.z+radius;z++){let row='';for(let x=first.x-radius;x<=first.x+radius;x++)row+=set.has(x+','+z)?'#':'.';lines.push(row);}
    return {grid:lines.join('\n'),count:points.length,center:[first.x,first.z]};
  }


  // Strict, bounded reconciliation of classic LevelDB version edits and journals.
  // Unsupported extensions, missing files and truncation prevent writeback.
  function concatBytes(parts){const n=parts.reduce((s,p)=>s+p.length,0);if(n>LIMIT)fail('Dados acima do limite.');const b=new Uint8Array(n);let p=0;for(const v of parts){b.set(v,p);p+=v.length;}return b;}
  function vint(n){if(!Number.isSafeInteger(n)||n<0)fail('Varint inválido.');const a=[];do{const v=n%128;n=Math.floor(n/128);a.push(v+(n?128:0));}while(n);return Uint8Array.from(a);}
  function sliceField(b,p,max=2*1048576){const n=varNum(b,p);if(n>max||n>b.length-p.p)fail('Campo LevelDB truncado ou acima do limite.');const v=b.subarray(p.p,p.p+n);p.p+=n;return v;}
  function fixed64(b,at){if(at+8>b.length)fail('Inteiro LevelDB truncado.');const d=view(b),n=d.getUint32(at,true)+d.getUint32(at+4,true)*4294967296;if(!Number.isSafeInteger(n))fail('Sequência acima do limite seguro.');return n;}
  function* journalRecords(raw){
    const b=u8(raw),d=view(b);let p=0,parts=[],length=0,fragmented=false;
    while(p<b.length){
      const remaining=32768-p%32768,available=Math.min(remaining,b.length-p);
      if(available<7){if(b.subarray(p,p+available).some(v=>v!==0))fail('Cauda de journal incompleta.');p+=available;continue;}
      const crc=d.getUint32(p,true),n=d.getUint16(p+4,true),type=b[p+6];
      if(!crc&&!n&&!type){if(b.subarray(p,p+available).some(v=>v!==0))fail('Preenchimento de journal inválido.');p+=available;continue;}
      if(n>available-7||type<1||type>4)fail('Fragmento de journal inválido.');
      const data=b.subarray(p+7,p+7+n),actual=crc32c(concatBytes([Uint8Array.of(type),data]));
      if(((((actual>>>15)|(actual<<17))+0xa282ead8)>>>0)!==crc)fail('CRC32C do journal inválido.');p+=7+n;
      if(type===1){if(fragmented)fail('Journal com fragmentação inválida.');yield data;}
      else if(type===2){if(fragmented)fail('Início de journal repetido.');fragmented=true;parts=[data];length=n;}
      else{if(!fragmented)fail('Fragmento sem início.');parts.push(data);length+=n;if(length>16*1048576)fail('Registro de journal acima do limite.');if(type===4){yield concatBytes(parts);fragmented=false;parts=[];length=0;}}
    }
    if(fragmented)fail('Journal termina com registro incompleto.');
  }
  function manifestState(raw){
    const files=new Map();let log=null,previous=0,last=null,next=null,comparator=null,edits=0;
    for(const b of journalRecords(raw)){if(++edits>100000)fail('MANIFEST acima do limite de registros.');const p={p:0};
      while(p.p<b.length){const t=varNum(b,p);if(t===1){comparator=dec.decode(sliceField(b,p,256));if(comparator!=='leveldb.BytewiseComparator')fail('Comparador desconhecido.');}
        else if(t===2)log=varNum(b,p);else if(t===3)next=varNum(b,p);else if(t===4)last=varNum(b,p);else if(t===9)previous=varNum(b,p);
        else if(t===5){const l=varNum(b,p);if(l>6)fail('Nível inválido.');sliceField(b,p,65536);}
        else if(t===6){const l=varNum(b,p),n=varNum(b,p);if(l>6)fail('Nível inválido.');files.delete(l+':'+n);}
        else if(t===7){const l=varNum(b,p),n=varNum(b,p),size=varNum(b,p);if(l>6||!n||size<48||size>LIMIT)fail('Tabela no MANIFEST inválida.');sliceField(b,p,65536);sliceField(b,p,65536);files.set(l+':'+n,{number:n,size});}
        else fail('Extensão do MANIFEST não reconhecida: '+t);
      }
    }
    if(comparator===null||log===null||last===null||next===null||!next||log>=next||previous>=next)fail('MANIFEST sem metadados obrigatórios.');
    const numbers=new Set();for(const f of files.values()){if(f.number>=next||numbers.has(f.number))fail('Numeração de tabelas inconsistente.');numbers.add(f.number);}
    return {log,previous,last,next,files:[...files.values()]};
  }
  function* batchRecords(b){
    if(b.length<12)fail('WriteBatch truncado.');const seq=fixed64(b,0),count=view(b).getUint32(8,true),p={p:12};if(count>200000||!Number.isSafeInteger(seq+count))fail('WriteBatch acima do limite.');
    for(let i=0;i<count;i++){if(p.p>=b.length)fail('WriteBatch truncado.');const type=b[p.p++];if(type!==0&&type!==1)fail('Tipo de WriteBatch não suportado.');const key=sliceField(b,p,65536),value=type===1?sliceField(b,p,16*1048576):new Uint8Array(0);yield {key,value,type,seq:seq+i};}
    if(p.p!==b.length)fail('WriteBatch contém bytes extras.');
  }
  async function resolveDatabase(zip,root){
    const curr=zip.entries.get(root+'db/CURRENT');if(!curr||curr.size>128)fail('CURRENT ausente ou inválido.');
    const name=dec.decode(await curr.read()).trim();if(!/^MANIFEST-\d+$/.test(name))fail('CURRENT inválido.');
    const mf=zip.entries.get(root+'db/'+name);if(!mf||mf.size>16*1048576)fail('MANIFEST ausente ou grande demais.');
    const state=manifestState(await mf.read()),tables=[],logs=[],available=new Map();
    for(const [path,e] of zip.entries){if(!path.startsWith(root+'db/'))continue;const m=/^(\d+)\.(ldb|sst|log)$/.exec(path.slice((root+'db/').length));if(!m)continue;const number=Number(m[1]);if(!Number.isSafeInteger(number))fail('Número de arquivo inválido.');if(m[2]==='log'){if(number>=state.log||number===state.previous)logs.push({path,e,number});}else{if(available.has(number))fail('Tabela duplicada.');available.set(number,{path,e});}}
    for(const f of state.files){const found=available.get(f.number);if(!found||found.e.size!==f.size)fail('Tabela ativa ausente ou com tamanho divergente: '+f.number);tables.push(found);}
    logs.sort((a,b)=>a.number-b.number);if(new Set(logs.map(l=>l.number)).size!==logs.length)fail('WAL duplicado.');
    return {state,tables,logs};
  }
  async function scanCurrent(input,onProgress=()=>{},onlyKey=null){
    const zip=input?.entries instanceof Map?input:openZip(input),root=worldRoot(zip),db=await resolveDatabase(zip,root),budget={bytes:256*1048576,blocks:50000};
    const players=new Map(),entities=new Map(),chunks=new Map();let records=0,maxSeq=db.state.last,retained=0,tables=0,walBytes=0,limited=false;
    const target=onlyKey===null?null:enc.encode(onlyKey);
    function add(map,id,r,limit,keep=true){
      const old=map.get(id);if(old&&old.seq===r.seq){if(old.type!==r.type||(keep&&r.type&&(!old.raw||old.raw.length!==r.value.length||!old.raw.every((x,i)=>x===r.value[i]))))fail('Registros conflitantes na mesma sequência.');return;}
      if(old&&old.seq>r.seq)return;if(!old&&map.size>=limit){limited=true;return;}
      const size=keep&&r.type?r.value.length:0;if(size>2*1048576||retained-(old?.raw?.length||0)+size>16*1048576){limited=true;return;}
      retained+=size-(old?.raw?.length||0);map.set(id,{seq:r.seq,type:r.type,raw:size?new Uint8Array(r.value):null});
    }
    function consume(r){
      if(++records>2000000)fail('Limite de registros atingido.');maxSeq=Math.max(maxSeq,r.seq);
      const k=r.key;if(target){if(k.length===target.length&&target.every((v,i)=>v===k[i]))add(players,onlyKey,r,1);return;}
      const head=new TextDecoder().decode(k.subarray(0,Math.min(k.length,80)));
      if(head==='~local_player'||head.startsWith('player_')||head.startsWith('legacy_console_player_'))add(players,head,r,64);
      else if(k.length===19&&head.startsWith('actorprefix'))add(entities,hexKey(k),r,8192);
      else if((k.length===10||k.length===14)&&k[k.length-2]===47){const d=view(k),x=d.getInt32(0,true),z=d.getInt32(4,true),dim=k.length===14?d.getInt32(8,true):0;if(Math.abs(x)<=1875000&&Math.abs(z)<=1875000&&dim>=0&&dim<=1024)add(chunks,[dim,x,z,k[k.length-1]].join(','),r,100000,false);}
    }
    if(db.tables.length>512||db.logs.length>128)fail('Banco acima do limite de análise.');
    for(const {e} of db.tables){for await(const r of tableRecords(await e.read(),budget))consume(r);if(++tables%8===0)onProgress('Tabelas ativas: '+tables+' / '+db.tables.length);}
    for(const {e} of db.logs){walBytes+=e.size;if(walBytes>64*1048576)fail('WAL acima do limite de análise.');for(const b of journalRecords(await e.read()))for(const r of batchRecords(b))consume(r);}
    const warnings=[];const visible=(map)=>[...map].filter(([,r])=>r.type===1&&r.raw).flatMap(([id,r])=>{try{return [{id,sequence:r.seq,summary:playerSummary(r.raw),raw:r.raw}];}catch(e){warnings.push(id+': '+e.message);return [];}});
    const coverage=new Map();for(const [key,r] of chunks)if(r.type===1){const [dim,x,z]=key.split(',').map(Number),id=[dim,x,z].join(',');coverage.set(id,{dim,x,z});}
    return {players:visible(players),entities:visible(entities),chunks:[...coverage.values()],tables,records,limited,warnings,maxSeq,db,zip,root,targetRecord:onlyKey!==null?players.get(onlyKey)||null:null,scope:'Tabelas ativas e WAL reconciliados por sequência, formato clássico reconhecido. Visualização de cobertura, não terreno.'};
  }
  // Bounded comparison of exact live values, not a compactor.
  async function logicalDatabase(source,onProgress=()=>{}){
    const zip=source?.entries instanceof Map?source:openZip(source),root=worldRoot(zip),db=await resolveDatabase(zip,root),budget={bytes:192*1048576,blocks:50000},records=new Map();
    let seen=0,retained=0,walBytes=0;
    function consume(r){
      if(++seen>1000000||r.key.length>65536)fail('Limite da comparação lógica atingido.');
      const id=hexKey(r.key),old=records.get(id);
      if(old&&old.seq>r.seq)return;
      if(old&&old.seq===r.seq){if(old.type!==r.type||(r.type===1&&(old.value.length!==r.value.length||!old.value.every((b,i)=>b===r.value[i]))))fail('Conflito de sequência no banco.');return;}
      const next=retained-(old?.value.length||0)+(r.type===1?r.value.length:0)+(old?0:id.length*2+128);
      if(next>48*1048576||(!old&&records.size>=100000))fail('Banco acima do orçamento de memória; nenhuma alteração autorizada.');
      retained=next;records.set(id,{seq:r.seq,type:r.type,value:r.type===1?new Uint8Array(r.value):new Uint8Array(0)});
    }
    if(db.tables.length>512||db.logs.length>128)fail('Banco acima do limite da comparação.');
    if(db.state.log&&!db.logs.some(l=>l.number===db.state.log))fail('WAL ativo ausente.');
    if(db.state.previous&&!db.logs.some(l=>l.number===db.state.previous))fail('WAL anterior ausente.');
    let n=0;
    for(const {e} of db.tables){if(e.size>64*1048576)fail('Tabela acima do orçamento.');for await(const r of tableRecords(await e.read(),budget))consume(r);if(++n%8===0)onProgress('Tabelas '+n+'/'+db.tables.length);}
    for(const {e} of db.logs){if((walBytes+=e.size)>64*1048576)fail('WAL acima do orçamento.');for(const b of journalRecords(await e.read()))for(const r of batchRecords(b))consume(r);}
    for(const [id,r] of records)if(r.type===0)records.delete(id);
    return {records,tables:db.tables.length};
  }
  async function compareLogicalDatabases(before,after,onProgress=()=>{}){
    const a=await logicalDatabase(before,onProgress),b=await logicalDatabase(after,onProgress);
    let changed=0,missing=0,added=0;
    for(const [id,x] of a.records){const y=b.records.get(id);if(!y)missing++;else if(x.value.length!==y.value.length||!x.value.every((v,i)=>v===y.value[i]))changed++;}
    for(const id of b.records.keys())if(!a.records.has(id))added++;
    return {equivalent:!changed&&!missing&&!added,sourceKeys:a.records.size,candidateKeys:b.records.size,changed,missing,added,sourceTables:a.tables,candidateTables:b.tables,scope:'Comparação exata de valores vivos no formato reconhecido e dentro dos limites; não certifica o jogo nem compacta.'};
  }
  function appendJournal(old,record){
    const parts=[old];let offset=old.length,p=0,first=true;
    while(p<record.length){let room=32768-offset%32768;if(room<7){parts.push(new Uint8Array(room));offset+=room;room=32768;}
      const n=Math.min(room-7,record.length-p),last=p+n===record.length,type=first?(last?1:2):(last?4:3),data=record.subarray(p,p+n),h=new Uint8Array(7),d=view(h),crc=crc32c(concatBytes([Uint8Array.of(type),data]));
      d.setUint32(0,(((crc>>>15)|(crc<<17))+0xa282ead8)>>>0,true);d.setUint16(4,n,true);h[6]=type;parts.push(h,data);offset+=7+n;p+=n;first=false;
    }
    return concatBytes(parts);
  }
  function oneBatch(key,value,seq){const h=new Uint8Array(12),d=view(h);d.setUint32(0,seq%4294967296,true);d.setUint32(4,Math.floor(seq/4294967296),true);d.setUint32(8,1,true);return concatBytes([h,Uint8Array.of(1),vint(key.length),key,vint(value.length),value]);}
  async function writePlayerCopy(input,id,expectedSeq,edits,onProgress=()=>{}){
    // Only exact local player key supported for experimental writeback.
    if(id!=='~local_player')fail('Gravação experimental disponível apenas para ~local_player.');
    const s=await scanCurrent(input,onProgress,id),r=s.players[0];
    if(s.limited||!r||r.sequence!==expectedSeq)fail('Registro atual não confirmado. Nenhuma alteração aplicada.');
    if(s.db.logs.length!==1||s.db.logs[0].number!==s.db.state.log||!s.db.state.log||s.db.state.previous!==0||s.db.state.log>=s.db.state.next)fail('O banco precisa ter exatamente um WAL ativo reconhecido; edição recusada.');
    if(!Object.keys(edits||{}).length)fail('Nenhuma edição selecionada.');
    const replacement=editPlayerRecord(r.raw,edits);if(replacement.length===r.raw.length&&replacement.every((v,i)=>v===r.raw[i]))fail('Nenhuma alteração efetiva.');
    const seq=s.maxSeq+1;if(!Number.isSafeInteger(seq))fail('Sequência fora do limite.');
    const wal=s.db.logs[0],original=await wal.e.read(),updated=appendJournal(original,oneBatch(enc.encode(id),replacement,seq));
    if(updated.length>64*1048576)fail('WAL de saída acima do limite.');
    let found=false;for(const b of journalRecords(updated))for(const rec of batchRecords(b))if(rec.seq===seq&&hexKey(rec.key)===hexKey(enc.encode(id))&&rec.type===1&&rec.value.length===replacement.length&&rec.value.every((v,i)=>v===replacement[i]))found=true;
    if(!found)fail('Verificação da alteração falhou.');
    const bytes=await repackCopy(s.zip,s.root,new Map([[wal.path.slice(s.root.length),updated]]),onProgress);
    const verify=await scanCurrent(await bytes.arrayBuffer(),onProgress,id),v=verify.players[0];if(verify.limited||!v||v.sequence!==seq||v.raw.length!==replacement.length||!v.raw.every((x,i)=>x===replacement[i]))fail('A releitura da cópia não confirmou a edição.');
    return {bytes,sequence:seq,summary:v.summary,changedFile:wal.path.slice(s.root.length)};
  }


  // Repackage one verified entry at a time; reuse validated compressed bytes.
  // Input is still a bounded in-memory ZIP; this is not full file streaming.
  async function repackCopy(zip,root,changes=new Map(),onProgress=()=>{}){
    const parts=[],records=[];let pos=0,total=0,count=0;
    for(const [path,e] of zip.entries){
      if(!path.startsWith(root)||path.endsWith('/')||ignored(path))continue;
      const rel=path.slice(root.length);if(rel==='sce_sys'||rel.startsWith('sce_sys/'))continue;
      const modified=changes.has(rel),data=modified?u8(changes.get(rel)):await e.read(),name=enc.encode(pathOK(rel));
      const reuse=!modified&&e.method===8&&e.packedData.length<data.length;
      const payload=reuse?e.packedData:data,method=reuse?8:0,crc=reuse?e.crc:crc32(data);
      if(++count>12000||name.length>65535||(total+=data.length)>LIMIT)fail('Cópia acima do limite.');
      const h=new Uint8Array(30+name.length),d=view(h);d.setUint32(0,0x04034b50,true);d.setUint16(4,20,true);d.setUint16(6,0x800,true);d.setUint16(8,method,true);d.setUint16(12,33,true);d.setUint32(14,crc,true);d.setUint32(18,payload.length,true);d.setUint32(22,data.length,true);d.setUint16(26,name.length,true);h.set(name,30);
      const c=new Uint8Array(46+name.length),v=view(c);v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,0x800,true);v.setUint16(10,method,true);v.setUint16(14,33,true);v.setUint32(16,crc,true);v.setUint32(20,payload.length,true);v.setUint32(24,data.length,true);v.setUint16(28,name.length,true);v.setUint32(42,pos,true);c.set(name,46);
      parts.push(new Blob([h,payload]));records.push(c);pos+=h.length+payload.length;
      if(pos>FILE_LIMIT)fail('Cópia acima do limite de importação.');
      if(count%64===0)onProgress('Reempacotando '+count+' arquivos…');
    }
    const cd=records.reduce((n,x)=>n+x.length,0),end=new Uint8Array(22),d=view(end);
    d.setUint32(0,0x06054b50,true);d.setUint16(8,count,true);d.setUint16(10,count,true);d.setUint32(12,cd,true);d.setUint32(16,pos,true);
    const out=new Blob([...parts,...records,end],{type:'application/zip'});if(out.size>FILE_LIMIT)fail('Cópia acima do limite de importação.');return out;
  }
  function validateStructure(raw){
    const b=u8(raw),r=parsePlayerNBT(b),dims=r.size?.value;
    if(r.format_version?.type!==3||r.format_version.value!==1||r.size?.type!==9||dims.length!==3||dims.some(n=>n.type!==3||!Number.isInteger(n.value)||n.value<1||n.value>64))fail('Formato ou tamanho de estrutura não reconhecido.');
    const size=dims.map(x=>x.value),volume=size.reduce((n,x)=>n*x,1);if(volume>24000)fail('Estrutura acima de 24000 blocos.');
    const st=r.structure?.value,origin=r.structure_world_origin?.value;
    if(r.structure?.type!==10||r.structure_world_origin?.type!==9||origin.length!==3||origin.some(x=>x.type!==3))fail('Estrutura sem origem ou conteúdo reconhecido.');
    if(st.entities?.type!==9||st.entities.value.length)fail('Estruturas com entidades não são importadas nesta versão.');
    const pal=st.palette?.value;if(st.palette?.type!==10||!pal.default||Object.keys(pal).length!==1||pal.default.type!==10)fail('Paleta de estrutura desconhecida.');
    const def=pal.default.value,blocks=def.block_palette;
    if(blocks?.type!==9||!blocks.value.length||blocks.value.length>4096||blocks.value.some(x=>x.type!==10||x.value.name?.type!==8||!/^minecraft:[a-z0-9_]+$/.test(x.value.name.value)||x.value.states?.type!==10||x.value.version?.type!==3))fail('Paleta de blocos não reconhecida.');
    if(def.block_position_data?.type!==10||Object.keys(def.block_position_data.value).length)fail('Dados de entidades de bloco não são importados.');
    const layers=st.block_indices?.value;
    if(st.block_indices?.type!==9||layers.length!==2||layers.some(l=>l.type!==9||l.value.length!==volume||l.value.some(n=>n.type!==3||!Number.isInteger(n.value)||n.value< -1||n.value>=blocks.value.length)))fail('Índices de blocos inválidos.');
    return {size,volume,blocks:blocks.value.length};
  }
  async function importStructureCopy(input,raw,name,onProgress=()=>{}){
    const info=validateStructure(raw);if(!/^bx:[a-z0-9_]{1,40}$/.test(name))fail('Use um nome bx: com até 40 letras minúsculas, números ou _.');
    const key='structuretemplate_'+name,s=await scanCurrent(input,onProgress,key);
    if(s.limited||s.targetRecord)fail('Nome já presente ou leitura incompleta; nenhum registro sobrescrito.');
    if(s.db.logs.length!==1||s.db.logs[0].number!==s.db.state.log||!s.db.state.log||s.db.state.previous!==0||s.db.state.log>=s.db.state.next)fail('Banco sem WAL único reconhecido.');
    const seq=s.maxSeq+1;if(!Number.isSafeInteger(seq))fail('Sequência fora do limite.');
    const wal=s.db.logs[0],updated=appendJournal(await wal.e.read(),oneBatch(enc.encode(key),u8(raw),seq));
    if(updated.length>64*1048576)fail('WAL acima do limite.');
    const bytes=await repackCopy(s.zip,s.root,new Map([[wal.path.slice(s.root.length),updated]]),onProgress);
    const check=await scanCurrent(await bytes.arrayBuffer(),onProgress,key),r=check.targetRecord;
    if(check.limited||!r||r.type!==1||r.seq!==seq||!r.raw||r.raw.length!==raw.length||!r.raw.every((x,i)=>x===raw[i]))fail('Releitura da estrutura não confirmou o registro.');
    return {bytes,name,info,sequence:seq};
  }
  async function upgradeResourcePack(files,input,worldVersion){
    const prior=await auditPacks(archiveFromMap(files),''),z=openZip(input),paths=[...z.entries.keys()].filter(p=>!p.endsWith('/')&&!ignored(p)),manifests=paths.filter(p=>/(^|\/)manifest\.json$/.test(p));
    if(manifests.length!==1)fail('Atualização aceita apenas um pacote gráfico independente.');
    const mp=manifests[0],prefix=mp.slice(0,-13),m=readManifest(await z.entries.get(mp).read()),h=m?.header,mods=m?.modules;
    if(!h||!packUUID(h.uuid)||!packVersion(h.version)||!Array.isArray(mods)||!mods.length||mods.some(x=>x?.type!=='resources'||!packUUID(x.uuid)||!packVersion(x.version))||m.dependencies?.length||m.subpacks?.length||paths.some(p=>!p.startsWith(prefix)))fail('Pacote de atualização não elegível.');
    const id=h.uuid.toLowerCase(),old=prior.packs.find(p=>p.id===id);
    if(!old||!prior.isolationCandidates.includes(id)||old.hasSubpacks||compare(h.version,old.version)<=0)fail('Somente pacote ativo independente com versão maior pode ser atualizado.');
    if(h.min_engine_version&&(!packVersion(h.min_engine_version)||compare(h.min_engine_version,worldVersion)>0))fail('Atualização exige versão de jogo superior ou desconhecida.');
    const oldManifest=readManifest(files.get(old.folder+'/manifest.json'));
    const oldModules=oldManifest.modules.map(q=>q.uuid.toLowerCase()).sort(),newModules=mods.map(q=>q.uuid.toLowerCase()).sort();
    if(JSON.stringify(oldModules)!==JSON.stringify(newModules))fail('UUIDs de módulos diferentes; atualização recusada.');
    const staged=new Map(files),refs=prior.refs.resource;
    for(const p of staged.keys())if(p.startsWith(old.folder+'/'))staged.delete(p);
    staged.set('world_resource_packs.json',enc.encode(JSON.stringify(refs.filter(r=>r.pack_id.toLowerCase()!==id))));
    const added=await appendPacks(staged,[input],worldVersion);
    if(added.additions.length!==1||added.additions[0].id!==id)fail('Atualização não confirmou pacote.');
    staged.set('world_resource_packs.json',enc.encode(JSON.stringify(refs.map(r=>r.pack_id.toLowerCase()===id?{...r,version:h.version}:r))));
    const checked=await auditPacks(archiveFromMap(staged),'');if(checked.uncertain||checked.packs.filter(p=>p.id===id&&p.enabled).length!==1)fail('Pilha de pacotes não confirmada.');
    files.clear();for(const [p,v] of staged)files.set(p,v);
    return {name:old.name,id,before:old.version,after:h.version};
  }
  async function repairTextureCase(files){
    const a=await auditPacks(archiveFromMap(files),''),fixes=[];
    if(a.uncertain)return fixes;
    for(const pack of a.packs){
      if(!a.isolationCandidates.includes(pack.id)||pack.hasSubpacks||pack.legacy||pack.sky)continue;
      const root=pack.folder+'/',paths=[...files.keys()].filter(p=>p.startsWith(root+'textures/items/')&&/\.png$/i.test(p)).map(p=>p.slice(root.length,-4));
      const file=root+'textures/item_texture.json',raw=files.get(file);if(!raw)continue;
      let json;try{json=JSON.parse(dec.decode(raw));}catch{continue;}
      let changed=false;
      for(const item of Object.values(json?.texture_data||{})){
        const t=item?.textures;if(typeof t!=='string'||!/^textures\/items\/[a-zA-Z0-9_/-]+$/.test(t)||paths.includes(t))continue;
        const matches=paths.filter(p=>p.toLowerCase()===t.toLowerCase());if(matches.length!==1)continue;
        if(a.packs.some(p=>p.enabled&&p.folder!==pack.folder&&[...files.keys()].some(n=>n.toLowerCase()===(p.folder+'/'+t+'.png').toLowerCase())))continue;
        item.textures=matches[0];changed=true;fixes.push({file,from:t,to:matches[0]});
      }
      if(changed)files.set(file,enc.encode(JSON.stringify(json)));
    }
    return fixes;
  }
  // Differential backup of a flat world: compare bytes, store changed files
  // and deletions; restore only against the exact baseline CRC and length.
  async function differentialBackup(base,current,onProgress=()=>{}){
    const bz=openZip(base),cz=openZip(current),br=worldRoot(bz),cr=worldRoot(cz);
    const rel=(zip,root)=>new Map([...zip.entries].filter(([p])=>p.startsWith(root)&&!p.endsWith('/')&&!ignored(p)&&!p.slice(root.length).startsWith('sce_sys/')).map(([p,e])=>[p.slice(root.length),e]));
    const bm=rel(bz,br),cm=rel(cz,cr),files=new Map(),changed=[],deleted=[];let checked=0;
    for(const [p,e] of cm){const v=await e.read(),prior=bm.get(p);let equal=false;if(prior&&prior.size===e.size&&prior.crc===e.crc){const old=await prior.read();equal=old.every((x,i)=>x===v[i]);}
      if(!equal){changed.push(p);files.set('changed/'+p,v);}if(++checked%64===0)onProgress('Comparando '+checked+' arquivos…');}
    for(const p of bm.keys())if(!cm.has(p))deleted.push(p);
    const manifest={format:'bx-delta-1',baseSize:u8(base).length,baseCRC:crc32(u8(base)),changed,deleted};
    files.set('bx-delta.json',enc.encode(JSON.stringify(manifest)));
    const bytes=zipStore(files,true);if(bytes.size>FILE_LIMIT)fail('Backup incremental acima do limite.');
    return {bytes,changed:changed.length,deleted:deleted.length};
  }
  async function restoreDifferential(base,delta,onProgress=()=>{}){
    const bz=openZip(base),root=worldRoot(bz),dz=openZip(delta),m=dz.entries.get('bx-delta.json');if(!m||m.size>1048576)fail('Manifesto incremental inválido.');
    const info=JSON.parse(dec.decode(await m.read()));if(info.format!=='bx-delta-1'||info.baseSize!==u8(base).length||info.baseCRC!==crc32(u8(base))||!Array.isArray(info.changed)||!Array.isArray(info.deleted)||info.changed.length+info.deleted.length>12000)fail('Backup não corresponde à base selecionada.');
    const paths=[...info.changed,...info.deleted];if(new Set(paths).size!==paths.length||paths.some(p=>typeof p!=='string'||p.endsWith('/')||p==='sce_sys'||p.startsWith('sce_sys/')||!pathOK(p)))fail('Caminhos incrementais inválidos.');
    if(dz.entries.size!==info.changed.length+1)fail('Arquivos incrementais inesperados.');
    const files=new Map();for(const [p,e] of bz.entries)if(p.startsWith(root)&&!p.endsWith('/')&&!ignored(p)&&!p.slice(root.length).startsWith('sce_sys/'))files.set(p.slice(root.length),await e.read());
    for(const p of info.deleted)if(!files.delete(p))fail('Arquivo removido não encontrado na base.');
    for(const p of info.changed){const e=dz.entries.get('changed/'+p);if(!e)fail('Arquivo incremental ausente.');files.set(p,await e.read());}
    const bytes=zipStore(files,true);if(bytes.size>FILE_LIMIT)fail('Cópia acima do limite.');
    await inspectMap(await bytes.arrayBuffer(),onProgress);
    return bytes;
  }

  return {openMapFile,hardwareProfile,createFPSPack,prepareFPSWorld,compareLogicalDatabases,performanceOverview,compareNativeMetadata,compareWorldArchives,verifyPreparedDatabase,prepareLargeMap,repackCopy,validateStructure,importStructureCopy,upgradeResourcePack,repairTextureCase,differentialBackup,restoreDifferential,optimizeItemTextures,regionSummary,comparePerformance,savedStructures,itemCatalog,plainInventory,inventoryDonor,insertPlainItems,journalRecords,manifestState,batchRecords,appendJournal,oneBatch,scanCurrent,writePlayerCopy,parsePlayerNBT,playerSummary,editPlayerRecord,tableRecords,inspectLevelRecords,chunkGrid,crc32,archiveFingerprint,crc32c,checkTable,textureResizePlan,pathOK,openZip,zipStore,parseSFO,levelMeta,auditPacks,inspectMap,inspectRecovery,advancedAudit,worldSearch,reorderResource,inspect,prepareCopy,packageSave,exportWorld,limits:{input:FILE_LIMIT,expanded:LIMIT,largeInput:LARGE_INPUT,largeExpanded:LARGE_EXPANDED,savePayload:SAVE_PAYLOAD}};
})();

