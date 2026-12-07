/* Browser-controller integration tests. No PS4 API is mocked as completed
 * unless the simulated server explicitly acknowledges installed:true. */
async function runUITests(fs,vm,platform,root) {
  const html=await fs.readFile(root+'/web/index.html','utf8');
  const core=await fs.readFile(root+'/web/core.js','utf8');
  const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  const world=new Uint8Array(await fs.readFile(root+'/tests/test-data/world.mcworld'));
  const newer=new Uint8Array(await fs.readFile(root+'/tests/test-data/newer.mcworld'));
  const donor=new Uint8Array(await fs.readFile(root+'/tests/test-data/save.zip'));
  let checks=0;
  const check=(v,message)=>{if(!v)throw new Error(message);checks++;};
  function setup(mode='success'){
    const nodes=new Map(),requests=[];let api;
    const node=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',textContent:'',className:'',hidden:false,disabled:false,files:[],events:{},addEventListener(name,fn){this.events[name]=fn;},replaceChildren(...items){this.children=items;}});return nodes.get(id);};
    function XHR(){this.upload={};this.open=(method,path)=>{this.path=path;requests.push({method,path});};this.setRequestHeader=()=>{};this.send=bytes=>{
      if(mode==='network'){this.onerror();return;}
      const out=api.openZip(bytes);check(out.entries.has('level.dat')&&out.entries.has('db/CURRENT'),'Upload must contain a flat Bedrock world');check(![...out.entries.keys()].some(p=>p.startsWith('PS4/')),'No USB export prefix sent to native installer');
      this.status=200;this.responseText=JSON.stringify(mode==='server-error'?{ok:false,error:'Native write failed'}:mode==='not-installed'?{ok:true,installed:false}:{ok:true,installed:true,saveId:'BedrockWorldnew1234567@P1'});
      this.upload.onprogress({lengthComputable:true,loaded:bytes.length,total:bytes.length});this.onload();
    };}
    const context=vm.createContext({...platform,setTimeout,clearTimeout,document:{getElementById:node,createElement:()=>({})},location:{hash:'',pathname:'/'},history:{replaceState(){}},XMLHttpRequest:XHR,
      fetch:async(path)=>{requests.push({method:'GET',path});if(path.endsWith('/worlds'))return {ok:true,headers:{get:()=> 'application/json'},json:async()=>({ok:true,worlds:mode==='empty'?[]:[{id:0,name:'Modelo local',saveId:'BedrockWorldabc123XYZ0@P1'}]})};return {ok:true,headers:{get:()=> 'application/zip'},arrayBuffer:async()=>donor.buffer.slice(donor.byteOffset,donor.byteOffset+donor.length)};}});
    vm.runInContext(core+'\nglobalThis.api=Bridge;\n'+script,context);api=context.api;
    return {node,requests,click:async id=>node(id).events.click(),change:async id=>node(id).events.change()};
  }
  async function connect(t){t.node('key').value='0123456789abcdef0123456789abcdef';await t.click('connect');}
  async function select(t,data=world){t.node('model').value='0';t.node('world').files=[{size:data.length,arrayBuffer:async()=>data.buffer.slice(data.byteOffset,data.byteOffset+data.length)}];await t.change('world');}
  let t=setup();await connect(t);await select(t);check(!t.node('install').disabled,'Connected page accepts a map');await t.click('install');check(t.requests.length===3,'One worlds lookup, one model read, one upload');check(t.requests[2].method==='POST','Final install requires POST');check(t.node('status').textContent.includes('Novo mundo gravado'),'Success only after server acknowledgement');check(t.node('install').disabled,'Repeated click disabled after confirmed installation');
  t=setup('server-error');await connect(t);await select(t);await t.click('install');check(t.node('status').className==='error'&&t.node('status').textContent==='Native write failed','Native error never presented as success');
  t=setup('not-installed');await connect(t);await select(t);await t.click('install');check(t.node('status').className==='error','ok:true without installed:true must fail');
  t=setup('network');await connect(t);await select(t);await t.click('install');check(t.node('status').textContent.includes('pode ter começado'),'Ambiguous network failure warns about possible completion');
  t=setup();await connect(t);await select(t,newer);await t.click('install');check(!t.requests.some(r=>r.method==='POST'),'Newer worlds must be rejected before any upload');
  t=setup('empty');await connect(t);check(t.node('import').hidden&&t.node('status').className==='error','No model means no import enabled');
  t=setup();t.node('key').value='invalid';await t.click('connect');check(t.requests.length===0,'Malformed pairing code never sent');
  return {checks,status:'passed',scope:'Browser request sequence and error reporting; no native PS4 execution'};
}
if(typeof module!=='undefined')module.exports=runUITests;
if(typeof require!=='undefined'&&require.main===module){runUITests(require('node:fs/promises'),require('node:vm'),{TextEncoder,TextDecoder,Uint8Array,Uint32Array,DataView,ArrayBuffer,Blob,DecompressionStream,AbortController},require('node:path').join(__dirname,'..')).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});}
