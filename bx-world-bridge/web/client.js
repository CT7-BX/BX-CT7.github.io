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
  async prepare(input,model,fromBackup=false,isolateLegacySky=false,performanceProfile='original') {
    this.progress({status:'preparing',message:'Lendo o modelo diretamente do PS4…'});
    const template=await this.request('template/'+encodeURIComponent(model),{timeout:180000});
    if(!(template instanceof Uint8Array))throw new Error('O PS4 não retornou um modelo de mundo.');
    const result=await Bridge.inspect(input,template,message=>this.progress({status:'validating',message}),{fromConsoleBackup:fromBackup,isolateLegacySky,performanceProfile});
    if(!result.files.has('levelname.txt'))result.files.set('levelname.txt',new TextEncoder().encode(result.name));
    return {result,body:Bridge.zipStore(result.files,true)};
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
  async install(model,id,bytes,options={}) {
    const previous=await this.request('job/'+id);
    if(previous.found){
      if(this.terminal(previous))return this.checked(previous);
      return await this.resume(id);
    }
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
