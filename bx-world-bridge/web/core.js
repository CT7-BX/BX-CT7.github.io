/* BX World Bridge 0.1.0 — local preparation of decrypted Bedrock saves. */
'use strict';
const Bridge = (() => {
  const enc = new TextEncoder(), dec = new TextDecoder('utf-8', {fatal:true});
  const LIMIT = 512 * 1024 * 1024, FILE_LIMIT = 256 * 1024 * 1024;
  const fail = message => { throw new Error(message); };
  const u8 = value => value instanceof Uint8Array ? value : new Uint8Array(value);
  const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const table = Uint32Array.from({length:256}, (_,i) => { for(let j=0;j<8;j++) i=i&1 ? 0xedb88320^(i>>>1) : i>>>1; return i>>>0; });
  function crc32(bytes) { let c=0xffffffff; for(let i=0;i<bytes.length;i++)c=table[(c^bytes[i])&255]^(c>>>8); return (c^0xffffffff)>>>0; }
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
  function openZip(input) {
    const bytes=u8(input), d=view(bytes); if(bytes.length>FILE_LIMIT)fail('Cada arquivo de entrada deve ter no máximo 256 MiB nesta versão.');
    if(bytes.length<22)fail('Arquivo inválido: selecione um .mcworld ou ZIP.');
    let end=-1;
    for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--)if(d.getUint32(p,true)===0x06054b50 && p+22+d.getUint16(p+20,true)===bytes.length){end=p;break;}
    if(end<0)fail('Não foi possível localizar o índice do ZIP.');
    const count=d.getUint16(end+10,true), cdSize=d.getUint32(end+12,true), start=d.getUint32(end+16,true);
    if(d.getUint16(end+4,true)||d.getUint16(end+6,true)||d.getUint16(end+8,true)!==count)fail('ZIP dividido em partes não é suportado.');
    if(count===65535||start===0xffffffff||cdSize===0xffffffff)fail('ZIP64 não é suportado nesta versão.');
    if(count>12000||start+cdSize!==end)fail('Índice ZIP inválido ou com arquivos demais.');
    const entries=new Map(),ranges=[];let p=start,total=0;
    for(let i=0;i<count;i++) {
      if(p+46>end||d.getUint32(p,true)!==0x02014b50)fail('Índice ZIP danificado.');
      const flags=d.getUint16(p+8,true), method=d.getUint16(p+10,true), crc=d.getUint32(p+16,true), packed=d.getUint32(p+20,true), size=d.getUint32(p+24,true), nl=d.getUint16(p+28,true), xl=d.getUint16(p+30,true), cl=d.getUint16(p+32,true), offset=d.getUint32(p+42,true);
      if(p+46+nl+xl+cl>end||d.getUint16(p+34,true))fail('Entrada ZIP inválida.');
      const path=pathOK(dec.decode(bytes.subarray(p+46,p+46+nl)));
      if(flags&1)fail('ZIP protegido por senha não é suportado.');
      if(method!==0&&method!==8)fail('Use um ZIP comum, com compressão Deflate ou sem compressão.');
      if(entries.has(path))fail('O ZIP contém nomes de arquivo duplicados.');
      if(size>LIMIT||(total+=size)>LIMIT)fail('O ZIP ultrapassa o limite de 512 MiB descompactados.');
      if(offset+30>start||d.getUint32(offset,true)!==0x04034b50)fail('Cabeçalho local do ZIP inválido.');
      const localNL=d.getUint16(offset+26,true), localXL=d.getUint16(offset+28,true), dataStart=offset+30+localNL+localXL;
      if(dataStart+packed>start || d.getUint16(offset+8,true)!==method || d.getUint16(offset+6,true)!==flags || dec.decode(bytes.subarray(offset+30,offset+30+localNL))!==path)fail('Cabeçalhos ZIP inconsistentes.');
      if((d.getUint32(p+38,true)>>>16 & 0xf000)===0xa000)fail('Links simbólicos não são suportados.');
      ranges.push([offset,dataStart+packed]);
      if(path.endsWith('/')&&size)fail('Diretório ZIP contém dados inesperados.');
      if(method===0&&packed!==size)fail('Tamanho ZIP sem compressão inconsistente.');
      entries.set(path,{path,size,read:async()=>{const data=bytes.subarray(dataStart,dataStart+packed);const out=method===0?data:await inflateRaw(data,size);if(out.length!==size||crc32(out)!==crc)fail('Falha de integridade no arquivo '+path);return out;}});
      p+=46+nl+xl+cl;
    }
    if(p!==end)fail('Tamanho do índice ZIP inconsistente.');
    ranges.sort((a,b)=>a[0]-b[0]);for(let i=1;i<ranges.length;i++)if(ranges[i][0]<ranges[i-1][1])fail('Entradas ZIP sobrepostas.');
    for(const path of entries.keys()){const parts=path.split('/');if(path.endsWith('/')&&entries.has(path.slice(0,-1)))fail('Conflito de arquivo e diretório no ZIP.');for(let i=1;i<parts.length;i++)if(parts[i]&&entries.has(parts.slice(0,i).join('/')))fail('Conflito de arquivo e diretório no ZIP.');}
    return {entries,total};
  }
  function zipStore(files, asBlob=false) {
    const records=[], parts=[];let pos=0,total=0;
    if(files.size>12000)fail('Arquivos demais na saída.');
    for(const [path,data0] of files) {
      pathOK(path);const name=enc.encode(path),data=u8(data0), crc=crc32(data);
      if(name.length>65535||(total+=data.length)>LIMIT)fail('Pacote de saída acima do limite.');
      const h=new Uint8Array(30+name.length),d=view(h);d.setUint32(0,0x04034b50,true);d.setUint16(4,20,true);d.setUint16(6,0x800,true);d.setUint16(12,33,true);d.setUint32(14,crc,true);d.setUint32(18,data.length,true);d.setUint32(22,data.length,true);d.setUint16(26,name.length,true);h.set(name,30);
      const c=new Uint8Array(46+name.length),v=view(c);v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,0x800,true);v.setUint16(14,33,true);v.setUint32(16,crc,true);v.setUint32(20,data.length,true);v.setUint32(24,data.length,true);v.setUint16(28,name.length,true);v.setUint32(42,pos,true);c.set(name,46);
      parts.push(h,data);records.push(c);pos+=h.length+data.length;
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
  function worldRoot(zip){const roots=[...zip.entries.keys()].filter(p=>!ignored(p)&&/(^|\/)level\.dat$/.test(p)).map(p=>p.slice(0,-9)).filter(root=>[...zip.entries.keys()].some(p=>p.startsWith(root+'db/')&&!p.endsWith('/')));if(roots.length!==1)fail('Selecione um único mundo Bedrock com level.dat e pasta db/.');return roots[0];}
  // Analyze embedded pack metadata without executing scripts or altering source files.
  async function indexAddon(input, name) {
    const archive = openZip(input);
    const bundle = /\.mcaddon$/i.test(name);
    if (!bundle && !/\.mcpack$/i.test(name)) fail('Selecione um .mcpack ou .mcaddon.');
    const virtual = {entries:new Map()};
    const issues = [];
    let expanded = archive.total;
    let count = 0;
    const index = async (zip, label) => {
      const manifests = [...zip.entries].filter(([path]) =>
        !ignored(path) && /(^|\/)manifest\.json$/.test(path));
      if (manifests.length !== 1) fail(label + ': esperado um único manifest.json.');
      const [path, entry] = manifests[0];
      if (entry.size > 1048576) fail(label + ': manifesto acima de 1 MiB.');
      const manifest = JSON.parse(dec.decode(await entry.read()).replace(/^\uFEFF/, ''));
      const types = Array.isArray(manifest?.modules) ? manifest.modules.map(module => module?.type) : [];
      const resource = types.length > 0 && types.every(type => type === 'resources');
      const behavior = types.length > 0 && types.every(type => type === 'data' || type === 'script');
      if (!resource && !behavior) fail(label + ': tipos de módulo fora do escopo do diagnóstico.');
      if (manifest.format_version !== 2) fail(label + ': diagnóstico disponível para manifestos de formato 2.');
      const root = path.slice(0, -'manifest.json'.length);
      const folder = (resource ? 'resource_packs' : 'behavior_packs') + '/pack-' + (++count);
      for (const [file, content] of zip.entries) {
        if (file.startsWith(root) && !file.endsWith('/') && !ignored(file)) {
          if (virtual.entries.size >= 12000) fail('Arquivos demais no conjunto de complementos.');
          virtual.entries.set(folder + '/' + file.slice(root.length), content);
        }
      }
    };
    if (bundle) {
      const entries = [...archive.entries].filter(([path]) => !ignored(path));
      const packs = entries.filter(([path]) => /\.mcpack$/i.test(path));
      if (!packs.length || packs.length > 64) fail('O .mcaddon deve conter de 1 a 64 arquivos .mcpack.');
      for (const [path] of entries) {
        if (/\.mcworld$/i.test(path)) issues.push(path + ': mundo incluído, fora do diagnóstico de complementos.');
      }
      for (const [path, entry] of packs) {
        const pack = openZip(await entry.read());
        expanded += pack.total;
        if (expanded > LIMIT) fail('O conjunto ultrapassa 512 MiB expandidos.');
        try { await index(pack, path); }
        catch (error) { issues.push(path + ': ' + error.message); }
      }
    } else {
      await index(archive, name);
    }
    return {virtual, issues, expanded};
  }

  async function inspectAddon(input, name) {
    const {virtual, issues, expanded} = await indexAddon(input, name);
    const audit = await auditPacks(virtual, '');
    const seen = new Set();
    for (const pack of audit.packs) {
      if (seen.has(pack.id)) issues.push('UUID repetido no conjunto: ' + pack.id);
      seen.add(pack.id);
    }
    return {packs:audit.packs, issues:issues.concat(audit.issues), expanded};
  }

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
        if(!modulesValid)issues.push(folder+': módulo com UUID ou versão inválida');
        const legacy=content.some(n=>/^shaders\/(?:glsl|hlsl)\//i.test(n));
        const sky=content.some(n=>/(^|\/)(?:sky\.(?:material|fsh|vsh|vertex|fragment)|textures\/environment\/(?:overworld_cubemap\/|sun\.png|moon_phases\.png))/i.test(n));
        const cubes=content.filter(n=>/^textures\/environment\/overworld_cubemap\/cubemap_[0-5]\.png$/i.test(n));
        const missing=cubes.length?[0,1,2,3,4,5].filter(i=>!cubes.some(n=>n.toLowerCase().endsWith('/cubemap_'+i+'.png'))):[];
        const enabled=active.some(r=>r.kind===kind&&r.id===id&&same(r.version,m.header.version));
        const effects={particles:0,animations:0,controllers:0};
        for(const path of content){
          if(!/\.json$/i.test(path))continue;
          if(path.startsWith('particles/'))effects.particles++;
          else if(path.startsWith('animations/'))effects.animations++;
          else if(path.startsWith('animation_controllers/'))effects.controllers++;
        }
        const pack={folder,kind,id,name:String(m.header.name||folder),version:m.header.version,modules,modulesValid,dependencies:deps,enabled,legacy,sky,missingCubemap:missing,effects};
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
    const uncertain=blocked.some(x=>x.startsWith('behavior_packs/')||x==='world_behavior_packs.json'||x==='world_resource_packs.json')||active.some(r=>r.kind==='behavior'&&!packs.some(p=>p.kind==='behavior'&&p.id===r.id&&same(p.version,r.version)));
    const dependencyIds=new Set(packs.flatMap(p=>p.dependencies.filter(d=>uuid(d?.uuid)).map(d=>d.uuid.toLowerCase())));
    const candidates=uncertain?[]:packs.filter(p=>p.enabled&&p.kind==='resource'&&p.modulesValid&&p.modules.every(t=>t==='resources')&&p.legacy&&p.sky&&!dependencyIds.has(p.id)&&p.dependencies.length===0&&packs.filter(q=>q.id===p.id).length===1).map(p=>p.id);
    return {packs,issues:[...new Set(issues)],active,candidates,disabled:[],refs,uncertain};
  }
  function performanceProfile(value){return ['balanced','performance'].includes(value)?value:'original';}
  function textureHeader(data){
    if(data.length<33)return null;
    const d=new DataView(data.buffer,data.byteOffset,data.byteLength);
    if(d.getUint32(0)!==0x89504e47||d.getUint32(4)!==0x0d0a1a0a||d.getUint32(8)!==13||d.getUint32(12)!==0x49484452)return null;
    const width=d.getUint32(16),height=d.getUint32(20);
    if(!width||!height||width>65536||height>65536)return null;
    return {width,height,rgbaBytes:width*height*4};
  }
  function tableFooterReadable(bytes){
    // LevelDB footer stores two bounded varint block handles, followed by padding and magic.
    const end=bytes.length-48;
    if(end<0)return false;
    let at=end;
    const read=()=>{
      let value=0;
      for(let scale=1;at<end+40&&scale<=LIMIT;scale*=128){
        const byte=bytes[at++];
        value+=(byte&127)*scale;
        if(value>LIMIT)return null;
        if(!(byte&128))return value;
      }
      return null;
    };
    for(let i=0;i<2;i++){
      const offset=read(),size=read();
      if(offset===null||size===null||offset+size+5>end)return false;
    }
    return bytes.subarray(at,end+40).every(byte=>byte===0);
  }
  function performanceReport(stats,addons,wm){
    const packs=addons.packs.map(p=>({...p,textureStats:stats.packs.get(p.folder)||{count:0,rgbaBytes:0,maxTexture:null,large:[]}}));
    const active=packs.filter(p=>p.enabled);
    const unknownActive=addons.active.some(r=>packs.filter(p=>p.kind===r.kind&&p.id===r.id&&JSON.stringify(p.version)===JSON.stringify(r.version)).length!==1);
    const deps=new Set(packs.flatMap(p=>p.dependencies.filter(d=>typeof d?.uuid==='string').map(d=>d.uuid.toLowerCase())));
    const heavyCandidates=addons.uncertain||unknownActive?[]:active.filter(p=>p.kind==='resource'&&p.modulesValid&&p.modules.every(t=>t==='resources')&&!p.dependencies.length&&!deps.has(p.id)&&packs.filter(q=>q.id===p.id).length===1&&p.textureStats.maxTexture?.rgbaBytes>=16*1048576).map(p=>p.id);
    return {simulationDistance:Number.isInteger(wm.meta.serverChunkTickRange)?wm.meta.serverChunkTickRange:null,databaseBytes:stats.databaseBytes,databaseTables:stats.databaseTables,unverifiedFooters:stats.unverifiedFooters,databaseLogs:stats.databaseLogs,activeTextureCount:active.reduce((n,p)=>n+p.textureStats.count,0),activeRGBABytes:active.reduce((n,p)=>n+p.textureStats.rgbaBytes,0),heavyCandidates,packs:packs.map(p=>({id:p.id,name:p.name,enabled:p.enabled,...p.textureStats})),notes:['Estimativa RGBA de PNG, não consumo medido de VRAM.','Entradas ZIP passam por CRC; o diagnóstico LevelDB conta logs e confere assinaturas e limites do rodapé.','Distância de renderização e modo gráfico são configurados no jogo.']};
  }
  function tuneSimulation(files,profile,report,warnings){
    const cap=profile==='performance'?4:profile==='balanced'?6:null;
    if(cap===null)return;
    const raw=files.get('level.dat'),parsed=levelMeta(raw),tag=parsed.offsets.serverChunkTickRange,before=parsed.meta.serverChunkTickRange;
    if(!tag||tag.type!==3||!Number.isInteger(before)||before<4||before>32){warnings.push('Distância de simulação não reconhecida; mantida sem alteração.');return;}
    if(before<=cap)return;
    const copy=new Uint8Array(raw);new DataView(copy.buffer).setInt32(tag.offset,cap,true);
    if(levelMeta(copy).meta.serverChunkTickRange!==cap)fail('Falha ao verificar ajuste de simulação.');
    files.set('level.dat',copy);report.simulationChange={before,after:cap};
    warnings.push('Simulação reduzida de '+before+' para '+cap+' chunks na nova cópia. Pode alterar alcance de fazendas e entidades.');
  }
  async function scanWorld(world,root,wm,onProgress,options={},keepFiles=false) {
    const files=new Map(),warnings=[];let tables=0,checked=0,expanded=0;const names=new Set();const stats={packs:new Map(),databaseBytes:0,databaseTables:0,unverifiedFooters:0,databaseLogs:0};
    onProgress('Verificando os dados do mundo…');
    for(const [path,entry] of world.entries){if(!path.startsWith(root)||path.endsWith('/')||ignored(path))continue;const rel=path.slice(root.length);if(rel==='sce_sys'||rel.startsWith('sce_sys/')){if(options.fromConsoleBackup)continue;fail('O mapa de celular contém metadados de PS4 inesperados.');}if(enc.encode(rel).length>180||rel.split('/').length>32)fail('Caminho do mundo acima do limite do PS4: '+rel);const data=await entry.read();checked++;expanded+=data.length;names.add(rel);if(rel.startsWith('db/'))stats.databaseBytes+=data.length;if(/^db\/\d+\.log$/.test(rel))stats.databaseLogs++;const folder=/^resource_packs\/[^/]+\//.exec(rel)?.[0]?.slice(0,-1);if(folder&&/\.png$/i.test(rel)&&!rel.endsWith('/pack_icon.png')){const tex=textureHeader(data);if(tex){let q=stats.packs.get(folder);if(!q){q={count:0,rgbaBytes:0,maxTexture:null,large:[]};stats.packs.set(folder,q);}q.count++;q.rgbaBytes+=tex.rgbaBytes;const item={path:rel,...tex};if(!q.maxTexture||tex.rgbaBytes>q.maxTexture.rgbaBytes)q.maxTexture=item;if(tex.rgbaBytes>=4*1048576){q.large.push(item);q.large.sort((a,b)=>b.rgbaBytes-a.rgbaBytes);if(q.large.length>10)q.large.pop();}}}if(/^db\/.*\.(ldb|sst)$/.test(rel)){tables++;const tail=Array.from(data.slice(-8),x=>x.toString(16).padStart(2,'0')).join('');if(tail!=='57fb808b247547db')fail('Banco de dados com formato LevelDB não reconhecido: '+rel);if(!tableFooterReadable(data))stats.unverifiedFooters++;}if(keepFiles||rel==='db/CURRENT'||rel==='world_behavior_packs.json'||rel==='world_resource_packs.json')files.set(rel,data);if(checked%64===0)onProgress('Verificando '+checked+' arquivos…');}
    const current=files.get('db/CURRENT');if(!current)fail('O mundo não contém db/CURRENT.');const manifest=dec.decode(current).trim();if(!/^MANIFEST-\d+$/.test(manifest)||!names.has('db/'+manifest))fail('O manifesto do banco de dados está ausente.');
    if(!tables)warnings.push('Mundo sem tabelas .ldb/.sst: os dados podem estar apenas no log. A estrutura interna do banco não foi validada.');
    for(const n of ['world_behavior_packs.json','world_resource_packs.json'])if(files.has(n)){let packs;try{packs=JSON.parse(dec.decode(files.get(n)));}catch{fail(n+' está danificado.');}if(!Array.isArray(packs))fail(n+' precisa conter uma lista.');if(packs.length)warnings.push('O mundo referencia complementos/texturas. Arquivos externos ou protegidos podem faltar no PS4.');}
    if(wm.meta.experiments&&Object.values(wm.meta.experiments).some(v=>v===1||v===true))warnings.push('O mundo usa recursos experimentais; a comparação de versões não garante compatibilidade.');
    stats.databaseTables=tables;return {files,warnings:[...new Set(warnings)],tables,checked,expanded,stats};
  }
  async function inspectMap(input,onProgress=()=>{},options={}) {
    onProgress('Conferindo o ZIP do mapa…');
    const world=openZip(input),root=worldRoot(world),wm=levelMeta(await world.entries.get(root+'level.dat').read());
    const v=version(wm.meta);
    const {warnings,tables,checked,expanded,stats}=await scanWorld(world,root,wm,onProgress,options,false);
    const addons=await auditPacks(world,root);return {name:String(wm.meta.LevelName||'Mundo sem nome'),worldVersion:v.join('.'),storageVersion:wm.storage,tables,checked,expanded,warnings:[...warnings,...addons.issues],root,addons,performance:performanceReport(stats,addons,wm)};
  }
  async function inspect(worldBytes,saveBytes,onProgress=()=>{},options={}) {
    onProgress('Conferindo os arquivos ZIP…');const world=openZip(worldBytes),save=openZip(saveBytes);
    if(world.total+save.total>LIMIT)fail('A soma dos arquivos descompactados ultrapassa 512 MiB.');
    const sfoPaths=[...save.entries.keys()].filter(p=>!ignored(p)&&/(^|\/)sce_sys\/param\.sfo$/.test(p));if(sfoPaths.length!==1)fail('O modelo precisa conter um único save descriptografado, com sce_sys/param.sfo.');
    const prefix=sfoPaths[0].slice(0,-17),fields=parseSFO(await save.entries.get(sfoPaths[0]).read());
    if(fields.get('TITLE_ID')?.text!=='CUSA00265')fail('O modelo não é do CUSA00265. Selecione um mundo criado na sua instalação.');
    const saveId=fields.get('SAVEDATA_DIRECTORY')?.text;if(!/^BedrockWorld[A-Za-z0-9_-]+@P[1-4]$/.test(saveId||''))fail('O modelo não é um save de mundo Bedrock reconhecido.');
    if(!save.entries.get(prefix+'sce_sys/keystone')?.size)fail('O save modelo não contém sce_sys/keystone.');
    if(!save.entries.has(prefix+'level.dat'))fail('O modelo não contém level.dat. Atualize a lista e escolha outro mundo.');
    if([...save.entries.keys()].some(p=>!ignored(p)&&!p.endsWith('/')&&!p.startsWith(prefix)))fail('O modelo contém arquivos fora da pasta de um único mundo.');
    const root=worldRoot(world);const wm=levelMeta(await world.entries.get(root+'level.dat').read()),sm=levelMeta(await save.entries.get(prefix+'level.dat').read()),wv=version(wm.meta),sv=version(sm.meta);
    if(compare(wv,sv)>0||wm.storage>sm.storage)fail('O mapa foi salvo numa versão mais recente que o modelo do PS4. Esta ferramenta não faz downgrade.');
    const min=wm.meta.MinimumCompatibleClientVersion||wm.meta.minimumCompatibleClientVersion;
    if(Array.isArray(min)&&min.length>=3&&compare(min,sv)>0)fail('O mapa exige uma versão de Minecraft superior à do modelo.');
    const {files,warnings,tables,stats}=await scanWorld(world,root,wm,onProgress,options,true);
    const addons=await auditPacks(world,root);warnings.push(...addons.issues);
    const performance=performanceReport(stats,addons,wm),profile=options.fromConsoleBackup?'original':performanceProfile(options.performanceProfile);performance.profile=profile;
    const ids=new Set(!options.fromConsoleBackup&&(options.isolateLegacySky||profile!=='original')?addons.candidates:[]);
    if(profile==='performance')for(const id of performance.heavyCandidates)ids.add(id);
    if(ids.size){const list=addons.refs.resource.filter(r=>!ids.has(String(r?.pack_id).toLowerCase()));files.set('world_resource_packs.json',enc.encode(JSON.stringify(list)));addons.disabled=addons.packs.filter(p=>ids.has(p.id)).map(p=>p.name);warnings.push('Pacotes de recursos isolados na nova cópia: '+addons.disabled.join(', '));}
    tuneSimulation(files,profile,performance,warnings);
    for(const [path,entry] of save.entries)if(path.startsWith(prefix+'sce_sys/')&&!path.endsWith('/')&&!ignored(path))files.set(path.slice(prefix.length),await entry.read());
    return {files,prefix,saveId,worldVersion:wv.join('.'),ps4Version:sv.join('.'),name:String(wm.meta.LevelName||'Mundo sem nome'),warnings:[...new Set(warnings)],tables,addons,performance};
  }
  function packageSave(result) {
    const files=new Map();const prefix=result.prefix||result.saveId+'/';for(const [rel,data] of result.files)files.set(prefix+rel,data);
    const report={tool:'BX World Bridge',version:'0.1.0',status:'experimental — sem teste em console',titleId:'CUSA00265',targetPackageVersion:'03.43 (informada pelo usuário; não verificável pelo save)',worldName:result.name,worldVersion:result.worldVersion,templateVersion:result.ps4Version,saveId:result.saveId,outputPath:prefix,warnings:result.warnings,identity:'Mantida integralmente do modelo. Importar substituirá o mundo vazio usado como modelo.',database:'Arquivos copiados sem modificar o LevelDB; CRC32 e assinaturas de tabelas verificados. Não é uma validação completa de chunks.',encryption:'Saída descriptografada. Criptografia e reassinatura ficam a cargo do Apollo.',automation:'Preparação local; não acessa o PS4, PSN ou Realms.'};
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
  const editorFields = {
    Difficulty: [3, 0, 3], GameType: [3, 0, 2],
    SpawnX: [3, -29999984, 29999984], SpawnY: [3, -64, 319], SpawnZ: [3, -29999984, 29999984],
    dodaylightcycle: [1, 0, 1], keepinventory: [1, 0, 1]
  };

  function editLevel(raw, parsed, edits) {
    const copy = new Uint8Array(raw);
    const changes = {};
    if(parsed.meta.IsHardcore && (Object.hasOwn(edits,'GameType') || Object.hasOwn(edits,'Difficulty'))) {
      fail('Modo e dificuldade foram mantidos para o mundo Hardcore.');
    }
    for (const [key, value] of Object.entries(edits)) {
      const spec = Object.hasOwn(editorFields, key) ? editorFields[key] : null;
      if (!spec || !Number.isInteger(value) || value < spec[1] || value > spec[2]) {
        fail('Valor fora da faixa permitida para ' + key + '.');
      }
      const tag = parsed.offsets[key];
      if (tag?.type !== spec[0]) fail('Campo NBT ausente, duplicado ou de tipo inesperado: ' + key);
      if (spec[0] === 1) view(copy).setInt8(tag.offset, value);
      else view(copy).setInt32(tag.offset, value, true);
      changes[key] = {before:parsed.meta[key], after:value};
    }
    return {copy, changes};
  }

  function renameLevel(raw, parsed, title) {
    const encoded = enc.encode(title);
    if (!encoded.length || encoded.length > 128 || /[\u0000-\u001f\u007f]/.test(title) || dec.decode(encoded) !== title) {
      fail('Use um nome de 1 a 128 bytes UTF-8, sem caracteres de controle.');
    }
    const tag = parsed.offsets.LevelName;
    if (tag?.type !== 8) fail('O nome do mundo não é uma string NBT única.');
    const oldEnd = tag.offset + 2 + view(raw).getUint16(tag.offset, true);
    const copy = new Uint8Array(raw.length - oldEnd + tag.offset + 2 + encoded.length);
    copy.set(raw.subarray(0, tag.offset));
    view(copy).setUint16(tag.offset, encoded.length, true);
    copy.set(encoded, tag.offset + 2);
    copy.set(raw.subarray(oldEnd), tag.offset + 2 + encoded.length);
    view(copy).setUint32(4, copy.length - 8, true);
    return {copy, encoded};
  }

  async function updateWorldPacks(files, options) {
    const existing = {entries:new Map([...files].map(([path, bytes]) => [path,{size:bytes.length,read:async()=>bytes}]))};
    const base = await auditPacks(existing, '');
    if (base.uncertain || base.issues.some(issue=>issue.includes('Referência inválida'))) fail('Referências do mundo precisam ser diagnosticadas antes da edição.');
    const disable = new Set(options.disable || []);
    const activate = new Set(options.activate || []);
    const refs = {resource:base.refs.resource, behavior:base.refs.behavior};
    for (const id of disable) {
      if (!base.active.some(ref=>ref.id===id)) fail('UUID ativo não encontrado: ' + id);
    }
    for (const kind of Object.keys(refs)) refs[kind] = refs[kind].filter(ref=>!disable.has(ref.pack_id.toLowerCase()));
    for (const id of activate) {
      const packs=base.packs.filter(pack=>pack.id===id);
      if (disable.has(id) || packs.length!==1 || base.active.some(pack=>pack.id===id)) fail('Pacote inativo único não encontrado: ' + id);
      const [pack]=packs;
      refs[pack.kind].push({pack_id:id,version:pack.version});
    }
    if (options.addon) {
      const {virtual, issues, expanded} = await indexAddon(options.addon.bytes, options.addon.name);
      const existingBytes=[...files.values()].reduce((sum, bytes)=>sum+bytes.length,0);
      if(expanded+existingBytes>LIMIT || virtual.entries.size+files.size>12000) fail('A combinação de mapa e complemento excede os limites de preparação.');
      const incoming = await auditPacks(virtual, '');
      if (issues.length || !incoming.packs.length || incoming.issues.some(issue=>!issue.includes(': dependência ausente '))) {
        fail(issues.concat(incoming.issues).join(' ') || 'Nenhum pacote válido para aplicar.');
      }
      const ids = new Set(base.packs.map(pack=>pack.id).concat(base.active.map(pack=>pack.id)));
      for (const pack of incoming.packs) {
        if (ids.has(pack.id)) fail('UUID em conflito: ' + pack.id);
        ids.add(pack.id);
        refs[pack.kind].push({pack_id:pack.id,version:pack.version});
        for (const [path, entry] of virtual.entries) {
          if (!path.startsWith(pack.folder + '/')) continue;
          const dest = pack.kind + '_packs/bx-' + pack.id + path.slice(pack.folder.length);
          if (files.has(dest) || enc.encode(dest).length > 180 || dest.split('/').length > 32) fail('Caminho do complemento incompatível: ' + dest);
          files.set(dest, await entry.read());
        }
      }
    }
    for (const kind of Object.keys(refs)) {
      const path = 'world_' + kind + '_packs.json';
      if (refs[kind].length || files.has(path)) files.set(path,enc.encode(JSON.stringify(refs[kind],null,2)));
    }
    const entries = new Map([...files].map(([path, bytes])=>[path,{size:bytes.length,read:async()=>bytes}]));
    const result = await auditPacks({entries},'');
    for (const ref of result.active) {
      const packs = result.packs.filter(p=>p.id===ref.id && p.kind===ref.kind && String(p.version)===String(ref.version));
      if (packs.length!==1 || !packs[0].modulesValid) fail('Pacote ativo incompatível ou ausente: ' + ref.id);
      for (const dep of packs[0].dependencies) {
        if (dep?.module_name || !dep?.uuid || !Array.isArray(dep.version) ||
            !result.active.some(p=>p.id===String(dep.uuid).toLowerCase() && String(p.version)===String(dep.version))) {
          fail('Dependência ativa não confirmada para ' + packs[0].name + '.');
        }
      }
    }
    return result.active;
  }

  async function prepareWorldCopy(input, options={}, onProgress=()=>{}) {
    const world = openZip(input);
    let root;
    if (options.repair) {
      const candidates = [...world.entries.keys()].filter(path=>!ignored(path) && /(^|\/)level\.dat_old$/.test(path));
      const paths = [...world.entries.keys()];
      if (candidates.length!==1) fail('A recuperação exige um único level.dat_old.');
      root = candidates[0].slice(0,-'level.dat_old'.length);
      if (paths.some(path=>/(^|\/)level\.dat$/.test(path) && path!==root+'level.dat') ||
          !paths.some(path=>path.startsWith(root+'db/')&&!path.endsWith('/'))) fail('Pasta do mundo ambígua ou sem banco.');
      const primary = world.entries.get(root+'level.dat');
      let readable = false;
      if (primary) {
        try { levelMeta(await primary.read()); readable = true; } catch {}
      }
      if (readable) fail('O level.dat atual pôde ser lido. A recuperação requer que esteja ausente ou ilegível.');
      world.entries.set(root+'level.dat',world.entries.get(candidates[0]));
    } else {
      root = worldRoot(world);
    }
    const raw = await world.entries.get(root+'level.dat').read();
    const parsed = levelMeta(raw);
    version(parsed.meta);
    const {files} = await scanWorld(world, root, parsed, onProgress, {}, true);
    const {copy, changes} = editLevel(raw, parsed, options.edits || {});
    let level = copy;
    if (options.name !== undefined) {
      const title = options.name.trim();
      const renamed = renameLevel(copy, parsed, title);
      level = renamed.copy;
      files.set('levelname.txt',renamed.encoded);
      changes.LevelName = {before:parsed.meta.LevelName, after:title};
    }
    const verified = levelMeta(level).meta;
    for (const [field, entry] of Object.entries(changes)) {
      if (verified[field] !== entry.after) fail('Falha ao conferir edição de ' + field + '.');
    }
    files.set('level.dat',level);
    const activePacks = options.addon || options.disable?.length || options.activate?.length ? await updateWorldPacks(files, options) : null;
    const output = zipStore(files, true);
    if (output.size > FILE_LIMIT) fail('A cópia sem compressão ultrapassa 256 MiB.');
    return {output, changes, activePacks, recovered:!!options.repair};
  }

  async function renameWorld(input, name, onProgress=()=>{}) {
    return (await prepareWorldCopy(input,{name},onProgress)).output;
  }
  return {crc32,pathOK,openZip,zipStore,parseSFO,levelMeta,auditPacks,inspectAddon,inspectMap,inspect,packageSave,exportWorld,renameWorld,prepareWorldCopy,limits:{input:FILE_LIMIT,expanded:LIMIT}};
})();
