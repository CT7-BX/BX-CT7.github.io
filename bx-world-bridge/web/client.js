/* SPDX-License-Identifier: GPL-3.0-or-later */
class BXClient {
  constructor(token,options={}) {
    if(!/^[a-f0-9]{32}$/.test(token))throw new Error('Digite os 32 caracteres do código mostrado no PS4.');
    // Window.fetch requires its browser receiver, even when stored on a client.
    this.token=token;this.fetch=options.fetch||globalThis.fetch.bind(globalThis);
    this.XHR=options.XHR||globalThis.XMLHttpRequest;
    this.random=options.crypto||globalThis.crypto;
    this.delay=options.delay||((ms)=>new Promise(resolve=>setTimeout(resolve,ms)));
    this.progress=options.onProgress||(()=>{});
    this.pollDelay=options.pollDelay===undefined?1000:options.pollDelay;
    this.maxPolls=options.maxPolls||1200;
  }
  route(path){return '/api/'+this.token+'/'+path;}
  id(){
    if(!this.random?.getRandomValues)throw new Error('O navegador não oferece geração segura de identificadores. Atualize-o.');
    const bytes=this.random.getRandomValues(new Uint8Array(16));
    return Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
  }
  async request(path,options={}) {
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),options.timeout||60000);
    try {
      const response=await this.fetch(this.route(path),{method:options.method||'GET',body:options.body,signal:controller.signal,cache:'no-store',credentials:'omit',redirect:'error'});
      if(!response.ok)throw new Error('O PS4 não reconheceu a conexão. Confira o código e mantenha o aplicativo aberto.');
      if((response.headers.get('Content-Type')||'').includes('json')){
        const data=await response.json();
        if(!data.ok)throw new Error(data.error||'O console recusou a operação.');
        return data;
      }
      return new Uint8Array(await response.arrayBuffer());
    } catch(e) {if(e.name==='AbortError')throw new Error('Tempo limite ao consultar o PS4. Confira a rede e o aplicativo aberto.');throw e;} finally {clearTimeout(timer);}
  }
  async prepare(input,model,fromBackup=false,isolateLegacySky=false,performanceProfile='original',chunkMode=false,compact=false,removePacks=false,mapIndex=null) {
    this.progress({status:'preparing',message:'Lendo o modelo diretamente do PS4…'});
    const template=await this.request('template/'+encodeURIComponent(model),{timeout:180000});
    if(!(template instanceof Uint8Array))throw new Error('O PS4 não retornou um modelo de mundo.');
    if(mapIndex){
      const result=await Bridge.prepareLargeMap(mapIndex,{removePacks,performanceProfile:fromBackup?'original':performanceProfile},template);
      return {result,body:result.bytes};
    }
    const result=await Bridge.inspect(input,template,message=>this.progress({status:'validating',message}),{fromConsoleBackup:fromBackup,isolateLegacySky,performanceProfile,removePacks,reuseCompression:compact||!chunkMode});
    if(!result.files.has('levelname.txt'))result.files.set('levelname.txt',new TextEncoder().encode(result.name));
    const files=chunkMode?new Map([...result.files].filter(([path])=>!path.startsWith('sce_sys/'))):result.files;
    const body=Bridge.zipStore(files,true,(compact||!chunkMode)?result.reuse:null);return {result,body};
  }
  terminal(record){return ['complete','error','interrupted'].includes(record?.status);}
  checked(record) {
    if(record?.installed===true&&record.status==='complete')return record;
    const e=new Error(record?.error||'O PS4 não confirmou a gravação. Consulte o histórico antes de repetir.');
    e.record=record;throw e;
  }
  async resume(id) {
    if(!/^[a-f0-9]{32}$/.test(id))throw new Error('Identificador de operação inválido.');
    let errors=0,last;
    for(let i=0;i<this.maxPolls;i++){
      try {
        const record=await this.request('job/'+id);
        if(!record.found){const e=new Error('Operação sem registro. Confira os mundos do jogo antes de repetir o envio.');e.unknown=true;throw e;}
        errors=0;last=record;this.progress(record);
        if(this.terminal(record))return this.checked(record);
      }catch(e){
        if(e.record||e.unknown)throw e;
        if(++errors>=3){const err=new Error('Não foi possível confirmar o resultado. Reconecte e consulte esta operação antes de repetir.');err.jobId=id;err.uncertain=true;throw err;}
      }
      await this.delay(this.pollDelay);
    }
    const error=new Error('A operação continua sem confirmação. Consulte o histórico; o mapa pode ter sido gravado.');
    error.record=last;error.jobId=id;error.uncertain=true;throw error;
  }
  send(model,id,bytes) {
    return new Promise((resolve,reject)=>{
      const xhr=new this.XHR();xhr.open('POST',this.route('import/'+encodeURIComponent(model)+'/'+id));
      xhr.timeout=1200000;xhr.setRequestHeader('Content-Type','application/zip');
      const started=Date.now();xhr.upload.onprogress=e=>{if(e.lengthComputable&&e.total>0){const seconds=Math.max(0.1,(Date.now()-started)/1000),rate=e.loaded/1048576/seconds;this.progress({status:'receiving',progress:Math.round(30*e.loaded/e.total),message:'Enviando para o PS4: '+Math.round(100*e.loaded/e.total)+'% · '+rate.toFixed(1)+' MiB/s (média)'});}};
      xhr.onload=()=>{try{const data=JSON.parse(xhr.responseText);if(xhr.status!==200||!data.ok){const e=new Error(data.error||'O PS4 recusou o pacote.');e.uncertain=true;throw e;}resolve(data);}catch(e){e.uncertain=true;reject(e);}};
      xhr.onerror=xhr.ontimeout=xhr.onabort=()=>{const e=new Error('A conexão caiu; conferindo o resultado no console…');e.uncertain=true;reject(e);};
      xhr.send(bytes);
    });
  }
  async networkCheck(){const samples=[];for(let i=0;i<5;i++){const start=Date.now();try{await this.request('info',{timeout:5000});samples.push(Date.now()-start);}catch{samples.push(null);}}const good=samples.filter(v=>v!==null).sort((a,b)=>a-b);return {samples,success:good.length,total:5,medianMs:good.length?good[Math.floor(good.length/2)]:null};}
  async staged(){return await this.request('transfer-status',{timeout:20000});}
  async uploadChunks(model,id,bytes,options){
    const size=options.chunkBytes,fp=options.fingerprint||await Bridge.archiveFingerprint(bytes);
    if(size!==4*1048576||!bytes.size||!/^[a-f0-9]{8}$/.test(fp))throw new Error('Protocolo de blocos incompatível.');
    const key=encodeURIComponent(model)+'/'+id+'/'+fp+'/'+bytes.size;
    const ceiling=options.turbo&&[8*1048576,16*1048576].includes(options.maxChunkBytes)?options.maxChunkBytes:size;
    let blockSize=ceiling,streak=0,offset=0,failures=0,started=Date.now(),baseline=null,query=true,retries=0,acknowledged=0;
    const getOffset=async()=>{const r=await this.request('transfer/'+key,{timeout:20000});if(!Number.isSafeInteger(r.confirmed)||r.confirmed<0||r.confirmed>bytes.size||(r.confirmed!==bytes.size&&r.confirmed%size))throw Error('Offset de confirmação inválido.');return r.confirmed;};
    while(true){
      try{
        if(query){const next=await getOffset();if(next<offset)throw Error('O console perdeu a confirmação anterior; confira o envio temporário.');offset=next;query=false;if(baseline===null){baseline=offset;started=Date.now();}}
        if(options.shouldPause?.()){const paused=new Error('Envio pausado no último bloco confirmado. Selecione o mesmo mapa e pressione importar para continuar.');paused.paused=true;paused.uncertain=true;paused.jobId=id;throw paused;}
        if(offset===bytes.size)break;
        const block=bytes.slice(offset,Math.min(bytes.size,offset+blockSize));
        const crc=Bridge.crc32(new Uint8Array(await block.arrayBuffer())).toString(16).padStart(8,'0');
        const ack=await this.request('chunk/'+key+'/'+offset+'/'+crc,{method:'POST',body:block,timeout:180000});
        if(ack.confirmed!==offset+block.size)throw Error('Bloco não confirmado integralmente.');
        offset=ack.confirmed;failures=0;acknowledged++;if(++streak>=3){blockSize=Math.min(ceiling,blockSize*2);streak=0;}
        const elapsed=Math.max(0.1,(Date.now()-started)/1000),rate=(offset-baseline)/1048576/elapsed,eta=rate>0?Math.ceil((bytes.size-offset)/1048576/rate):null;
        this.progress({status:'receiving',confirmed:offset,total:bytes.size,retries,acknowledged,rate,blockBytes:block.size,progress:Math.round(30*offset/bytes.size),message:'Confirmados '+Math.round(100*offset/bytes.size)+'% · '+(offset/1048576).toFixed(1)+' / '+(bytes.size/1048576).toFixed(1)+' MiB · '+rate.toFixed(1)+' MiB/s'+(eta!==null?' · ~'+eta+' s restantes do envio':'')});
      }catch(e){
        if(e.paused)throw e;
        query=true;retries++;blockSize=Math.max(size,blockSize/2);streak=0;
        if(++failures>=8){const err=new Error('Envio por blocos interrompido: '+e.message+'. Selecione o mesmo mapa e perfil para retomar; não descarte se desejar continuar.');err.jobId=id;err.uncertain=true;throw err;}
        this.progress({status:'receiving',confirmed:offset,total:bytes.size,retries,acknowledged,message:'Conexão instável; reconectando e consultando o último bloco confirmado ('+failures+'/8)…'});
        await this.delay(Math.min(15000,500*2**failures));
      }
    }
    this.progress({status:'validating',progress:30,message:'Todos os blocos confirmados. Validando e instalando no PS4…'});
    // A lost commit response is recovered only through the durable installation receipt.
    try{const record=await this.request('commit/'+encodeURIComponent(model)+'/'+id,{method:'POST',body:new Uint8Array(0),timeout:1200000});if(!this.terminal(record))return await this.resume(id);return this.checked(record);}
    catch(e){if(e.record)throw e;try{return await this.resume(id);}catch(recovery){recovery.uncertain=true;recovery.jobId=id;throw recovery;}}
  }
  async install(model,id,bytes,options={}) {
    let previous;
    try{previous=await this.request('job/'+id);}catch(e){if(options.chunkBytes){e.uncertain=true;e.jobId=id;}throw e;}
    if(previous.found){
      if(this.terminal(previous))return this.checked(previous);
      return await this.resume(id);
    }
    if(options.chunkBytes)return await this.uploadChunks(model,id,bytes,options);
    if(options.recoverOnly){
      const error=new Error('O envio anterior continua sem registro. Confira os mundos antes de iniciar outro envio.');
      error.jobId=id;error.uncertain=true;throw error;
    }
    let stop=false,polling=false;
    const timer=setInterval(async()=>{
      if(stop||polling)return;polling=true;
      try{const r=await this.request('job/'+id);if(!stop&&r.found)this.progress(r);}catch{}finally{polling=false;}
    },Math.max(50,this.pollDelay));
    try {
      let record;
      try{record=await this.send(model,id,bytes);}catch(e){
        if(!e.uncertain)throw e;
        this.progress({status:'checking',message:e.message});return await this.resume(id);
      }
      if(!this.terminal(record))return await this.resume(id);
      this.progress(record);return this.checked(record);
    } finally {stop=true;clearInterval(timer);}
  }
}
