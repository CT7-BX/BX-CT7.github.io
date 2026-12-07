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
    this.chunkBytes=0;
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
  async prepare(input,model,fromBackup=false,isolateLegacySky=false,performanceProfile='original') {
    this.progress({status:'preparing',message:'Lendo o modelo diretamente do PS4…'});
    const template=await this.request('template/'+encodeURIComponent(model),{timeout:180000});
    if(!(template instanceof Uint8Array))throw new Error('O PS4 não retornou um modelo de mundo.');
    const result=await Bridge.inspect(input,template,message=>this.progress({status:'validating',message}),{fromConsoleBackup:fromBackup,isolateLegacySky,performanceProfile});
    if(!result.files.has('levelname.txt'))result.files.set('levelname.txt',new TextEncoder().encode(result.name));
    const files=this.chunkBytes
      ?new Map([...result.files].filter(([path])=>!path.startsWith('sce_sys/')))
      :result.files;
    return {result,body:Bridge.zipStore(files,true)};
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
      xhr.upload.onprogress=e=>{if(e.lengthComputable)this.progress({status:'receiving',progress:Math.round(30*e.loaded/e.total),message:'Enviando para o PS4: '+Math.round(100*e.loaded/e.total)+'%'});};
      xhr.onload=()=>{try{const data=JSON.parse(xhr.responseText);if(xhr.status!==200||!data.ok){const e=new Error(data.error||'O PS4 recusou o pacote.');e.uncertain=true;throw e;}resolve(data);}catch(e){e.uncertain=true;reject(e);}};
      xhr.onerror=xhr.ontimeout=xhr.onabort=()=>{const e=new Error('A conexão caiu; conferindo o resultado no console…');e.uncertain=true;reject(e);};
      xhr.send(bytes);
    });
  }
  async stageChunks(model,id,bytes) {
    const total=bytes.size;
    if(!total||!Number.isSafeInteger(this.chunkBytes)||this.chunkBytes<1||this.chunkBytes>1048576){
      throw new Error('Limites de envio em blocos inválidos.');
    }
    const route='chunk/'+encodeURIComponent(model)+'/'+id+'/'+total+'/';
    const checked=(data,min,max)=>{
      if(!Number.isSafeInteger(data.offset)||data.offset<min||data.offset>max)throw new Error('Posição do envio inválida.');
      return data.offset;
    };
    let offset=checked(await this.request(route+'0'),0,total), failures=0;
    const started=Date.now(), initial=offset;
    while(offset<total){
      const next=Math.min(offset+this.chunkBytes,total);
      try{
        const result=await this.request(route+offset,{method:'POST',body:bytes.slice(offset,next)});
        offset=checked(result,next,next);failures=0;
      }catch(error){
        if(++failures>=3)throw error;
        await this.delay(this.pollDelay);
        try{
          const confirmed=checked(await this.request(route+'0'),offset,next);
          if(confirmed!==offset&&confirmed!==next)throw new Error('Bloco confirmado parcialmente.');
          offset=confirmed;
        }catch{}
      }
      const percent=Math.round(100*offset/total);
      const speed=(offset-initial)/1048576/Math.max(0.1,(Date.now()-started)/1000);
      this.progress({status:'receiving',progress:Math.round(percent*0.3),message:'Envio confirmado: '+percent+'% · '+speed.toFixed(1)+' MiB/s'});
    }
  }
  async readBackup(id) {
    if(!/^[a-f0-9]{32}$/.test(id))throw new Error('Backup inválido.');
    if(!this.chunkBytes)return await this.request('backupfile/'+id,{timeout:180000});
    const {bytes}=await this.request('backup-size/'+id);
    if(!Number.isSafeInteger(bytes)||bytes<1||bytes>Bridge.limits.input)throw new Error('Tamanho do backup fora do limite.');
    const output=new Uint8Array(bytes);
    const started=Date.now();
    for(let at=0;at<bytes;at+=this.chunkBytes){
      for(let tries=0;;tries++){
        try{
          const data=await this.request('backup-part/'+id+'/'+at);
          if(!(data instanceof Uint8Array)||data.length!==Math.min(this.chunkBytes,bytes-at)){
            throw new Error('Bloco do backup incompleto.');
          }
          output.set(data,at);break;
        }catch(error){
          if(tries>=2)throw error;
          await this.delay(this.pollDelay);
        }
      }
      const read=Math.min(at+this.chunkBytes,bytes);
      const percent=Math.round(100*read/bytes);
      const speed=read/1048576/Math.max(0.1,(Date.now()-started)/1000);
      this.progress({status:'receiving',progress:percent,message:'Lendo backup: '+percent+'% · '+speed.toFixed(1)+' MiB/s'});
    }
    return output;
  }
  async install(model,id,bytes,options={}) {
    const previous=await this.request('job/'+id);
    if(previous.found){
      if(this.terminal(previous))return this.checked(previous);
      return await this.resume(id);
    }
    if(options.recoverOnly&&!this.chunkBytes){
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
      if(this.chunkBytes){
        try{await this.stageChunks(model,id,bytes);}catch(error){
          error.uncertain=true;error.jobId=id;throw error;
        }
      }
      try{
        record=this.chunkBytes
          ?await this.request('commit/'+encodeURIComponent(model)+'/'+id,{method:'POST',body:new Uint8Array(0),timeout:1200000})
          :await this.send(model,id,bytes);
      }catch(e){
        if(this.chunkBytes)e.uncertain=true;
        if(!e.uncertain)throw e;
        this.progress({status:'checking',message:e.message});return await this.resume(id);
      }
      if(!this.terminal(record))return await this.resume(id);
      this.progress(record);return this.checked(record);
    } finally {stop=true;clearInterval(timer);}
  }
}
