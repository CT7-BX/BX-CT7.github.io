// Browser-only compatibility diagnostics; never executes PS4 payloads.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('overrides/bx-hen-site/compatibility.js', 'utf8');

function testPage(storage, ua, details, setup) {
  function element(tag) {
    return {tagName: tag, children: [], textContent: '', attributes: {}, style: {},
      appendChild(x) { x.parentNode = this; this.children.push(x); return x; },
      removeChild(x) { this.children.splice(this.children.indexOf(x), 1); x.parentNode = null; },
      get firstChild() { return this.children[0] || null; },
      setAttribute(k,v) { this.attributes[k] = v; },
      focus() {}, select() {},
    };
  }
  const main = element('main');
  const sidebar = element('nav');
  function find(id, root) {return root.id === id ? root : root.children.map(x => find(id,x)).find(Boolean);}
  const document = { readyState:'complete', documentElement:{clientWidth:1024,clientHeight:768},
    createElement: element, getElementById(id) {return find(id,main)||find(id,sidebar);},
    querySelector(selector) {return selector==='main.main'?main:selector==='.sidebar'?sidebar:null;},
  };
  const window = {localStorage:storage,sessionStorage:storage,screen:{width:1920,height:1080},devicePixelRatio:1};
  const navigator = {userAgent:ua||'Browser test',language:'pt-BR',onLine:true};
  if(setup)setup(window,navigator);
  vm.runInNewContext(source, {document,window,navigator,location:{protocol:'https:'},screen:window.screen,Date,Math,JSON}, {filename:'compatibility.js',timeout:1000});
  const section = find('bx-compat',main);
  section.children[1].children[1].children[0].onclick();
  const rows = find('bx-compat-results',main).children;
  return details ? {rows, section, navigator, report:find('bx-compat-report',main), status:find('bx-compat-status',main)} : rows;
}

function values(rows) {
  return Object.fromEntries(rows.map(row => [row.children[0].textContent, row.children[1].textContent]));
}

test('compatibility probes do not overwrite the legacy storage key or leave temporary keys', () => {
  const entries = new Map([['bx-hen-compatibility-probe','valor preservado'],['user-setting','persistente']]);
  const storage = {
    setItem(k,v) {entries.set(k,v);},
    getItem(k) {return entries.has(k)?entries.get(k):null;},
    removeItem(k) {entries.delete(k);},
  };
  const results = values(testPage(storage));
  assert.equal(results.localStorage,'operacional');
  assert.equal(results.sessionStorage,'operacional');
  assert.equal(entries.get('bx-hen-compatibility-probe'),'valor preservado');
  assert.equal(entries.get('user-setting'),'persistente');
  assert.equal(entries.size,2);
});

test('blocked storage is reported without interrupting other diagnostics', () => {
  const storage = {setItem() {throw new Error('blocked');},removeItem() {},getItem() {return null;}};
  const results = values(testPage(storage));
  assert.equal(results.localStorage,'bloqueado');
  assert.equal(results.sessionStorage,'bloqueado');
  assert.equal(results.HTTPS,'sim');
});


test('colliding compatibility probe never overwrites or removes existing data', () => {
  let writes = 0, deletes = 0;
  const storage = {
    getItem(k) {return k.startsWith('bx-hen-compatibility-probe-') ? 'existing' : null;},
    setItem() {writes++;},
    removeItem() {deletes++;},
  };
  const result = values(testPage(storage));
  assert.equal(result.localStorage, 'bloqueado');
  assert.equal(result.sessionStorage, 'bloqueado');
  assert.equal(writes, 0);
  assert.equal(deletes, 0);
});


test('compatibility report accepts canonical two-digit PS4 versions only', () => {
  const storage = {getItem(){return null;},setItem(){},removeItem(){}};
  for(const [ua, expected] of [
    ['Mozilla (PlayStation 4/13.53) WebKit', '13.53'],
    ['Mozilla (PlayStation 4/14.00) WebKit', '14.00'],
    ['Mozilla (PlayStation 4/14.02) WebKit', '14.02'],
    ['Mozilla (PlayStation 4/13.5) WebKit', 'Não informado'],
    ['Mozilla (PlayStation 4/14.0) WebKit', 'Não informado'],
    ['Mozilla (PlayStation 4/14.002) WebKit', 'Não informado'],
  ]) {
    const report = values(testPage(storage, ua));
    assert.equal(report['Firmware informado'], expected, ua);
    if(expected === '14.02')assert.equal(report['Alvo 13.53'], 'não confirmado');
  }
});


test('WebGL is unavailable rather than blocked when an old browser lacks canvas getContext', () => {
  const storage={getItem(){return null;},setItem(){},removeItem(){}};
  const result=values(testPage(storage));
  assert.equal(result.WebGL,'indisponível');
  assert.equal(result['Canvas 2D'],'indisponível');
});

test('TXT and JSON reports remain available when clipboard API is absent', () => {
  const storage={getItem(){return null;},setItem(){},removeItem(){}};
  const page=testPage(storage, 'Browser test', true);
  const buttons=page.section.children[1].children[1].children;
  const button=label=>buttons.find(x=>x.textContent===label);
  button('Copiar relatório TXT').onclick();
  assert.match(page.report.value, /BX-HEN/);
  assert.match(page.report.value, /Interface e relatório|interface e relatório/);
  assert.match(page.report.value, /HTTPS: sim/);
  assert.equal(page.report.attributes['aria-label'],'Relatório TXT local');
  assert.equal(page.report.style.display,'block');
  assert.match(page.status.textContent,/cópia manual/);
  assert.equal(page.status.attributes['aria-live'],'polite');
  button('Copiar relatório JSON').onclick();
  const report=JSON.parse(page.report.value);
  assert.equal(report.project,'BX-HEN');
  assert.equal(report.results.find(x=>x[0]==='HTTPS')[1],'sim');
  assert.equal(page.report.attributes['aria-label'],'Relatório JSON local');
  button('Limpar resultados').onclick();
  assert.equal(page.report.value,'');
  assert.equal(page.report.style.display,'none');
  assert.equal(page.rows.length,0);
});

test('history is bounded, compares actual changes and clears with reset', () => {
  const storage={getItem(){return null;},setItem(){},removeItem(){}};
  const page=testPage(storage,'Browser test',true);
  const buttons=page.section.children[1].children[1].children;
  const click=label=>buttons.find(x=>x.textContent===label).onclick();
  click('Comparar diagnósticos');
  assert.match(page.status.textContent,/pelo menos dois/);
  page.navigator.language='en-US';
  click('Executar testes locais');
  click('Comparar diagnósticos');
  assert.match(page.report.value,/Idioma do navegador: pt-BR → en-US/);
  assert.equal(page.report.attributes['aria-label'],'Comparação de diagnósticos');
  click('Executar testes locais');
  click('Comparar diagnósticos');
  assert.match(page.report.value,/Nenhuma diferença/);
  for(let i=0;i<7;i++)click('Executar testes locais');
  click('Histórico local');
  assert.match(page.status.textContent,/últimos 5 diagnósticos/);
  assert.equal(page.report.value.split('\n').filter(line=>/^\d+\./.test(line)).length,5);
  click('Limpar resultados');
  click('Histórico local');
  assert.match(page.status.textContent,/Nenhum diagnóstico/);
  assert.equal(page.report.value,'');
});

test('session export includes only bounded local reports and respects reset', () => {
  const storage={getItem(){return null;},setItem(){},removeItem(){}};
  const page=testPage(storage,'Browser test',true);
  const buttons=page.section.children[1].children[1].children;
  const click=label=>buttons.find(x=>x.textContent===label).onclick();
  for(let i=0;i<7;i++)click('Executar testes locais');
  click('Histórico JSON');
  const report=JSON.parse(page.report.value);
  assert.equal(report.project,'BX-HEN');
  assert.equal(report.reports.length,5);
  assert.equal(page.report.attributes['aria-label'],'Histórico JSON local');
  assert.match(page.status.textContent,/Nenhum dado enviado/);
  click('Limpar resultados');
  click('Histórico JSON');
  assert.match(page.status.textContent,/Nenhum diagnóstico/);
  assert.equal(page.report.value,'');
});
test('reference catalog separates documentation from installed components', () => {
  const storage={getItem(){return null;},setItem(){},removeItem(){}};
  const page=testPage(storage,'Browser test',true);
  page.section.children[1].children[1].children.find(x=>x.textContent==='Referências e licenças').onclick();
  assert.match(page.report.value,/Akatsuki: AGPL-3.0/);
  assert.match(page.report.value,/PhantomHEN V3: licença não identificada/);
  assert.match(page.report.value,/PS4 HEN Plugins: MIT/);
  assert.match(page.report.value,/não representam componentes instalados/);
});

test('new diagnostics hide stale exported reports and label the results region', () => {
  const storage={getItem(){return null;},setItem(){},removeItem(){}};
  const page=testPage(storage,'Browser test',true);
  const buttons=page.section.children[1].children[1].children;
  const click=label=>buttons.find(x=>x.textContent===label).onclick();
  click('Copiar relatório TXT');
  assert.equal(page.report.style.display,'block');
  click('Executar testes locais');
  assert.equal(page.report.value,'');
  assert.equal(page.report.style.display,'none');
  assert.equal(page.report.attributes['aria-label'],'Relatório JSON local');
  const region=page.section.children[1].children.find(x=>x.id==='bx-compat-results');
  assert.equal(region.attributes.role,'region');
  assert.equal(region.attributes['aria-label'],'Resultados dos diagnósticos locais');
  click('Referências e licenças');
  assert.match(page.report.value,/PhantomHEN-Webkit: repositório distinto/);
  assert.match(page.report.value,/14\.00 e 14\.02/);
});

test('search filters displayed rows without changing complete exports or history', () => {
  const storage={getItem(){return null;},setItem(){},removeItem(){}};
  const page=testPage(storage,'Browser test',true);
  const actions=page.section.children[1].children[1].children;
  const field=actions.find(x=>x.id==='bx-compat-filter');
  const click=label=>actions.find(x=>x.textContent===label).onclick();
  const total=page.rows.length;
  field.value='  HTTPS  ';field.oninput();
  assert.equal(page.rows.length,1);
  assert.equal(page.rows[0].children[0].textContent,'HTTPS');
  assert.match(page.status.textContent,/1 de /);
  click('Copiar relatório JSON');
  assert.equal(JSON.parse(page.report.value).results.length,total);
  field.value='zzzzzzzz-no-match';field.onchange();
  assert.equal(page.rows.length,0);
  field.value='';field.oninput();
  assert.equal(page.rows.length,total);
  field.value='HTTPS';field.oninput();
  click('Executar testes locais');
  assert.equal(field.value,'');
  assert.equal(page.rows.length,total);
  field.value='HTTPS';field.oninput();
  click('Limpar resultados');
  assert.equal(field.value,'');
  assert.equal(page.rows.length,0);
});

test('local module selection rejects unknown identifiers and verifies only registered local actions', () => {
  const storage={getItem(){return null;},setItem(){},removeItem(){}};
  const page=testPage(storage,'Browser test',true);
  const actions=page.section.children[1].children[1].children;
  const field=actions.find(x=>x.id==='bx-compat-module');
  const click=label=>actions.find(x=>x.textContent===label).onclick();
  assert.equal(field.children.length,16);
  field.value='unknown';click('Abrir módulo local');
  assert.match(page.status.textContent,/módulo local válido/);
  field.value='json';click('Abrir módulo local');
  assert.equal(JSON.parse(page.report.value).project,'BX-HEN');
  field.value='references';click('Abrir módulo local');
  assert.match(page.report.value,/Referências e licenças/);
  click('Verificar módulos locais');
  assert.match(page.status.textContent,/15 de 15 registros locais válidos/);
  assert.match(page.report.value,/não testa binários ou carregadores HEN/);
  assert.equal(page.report.attributes['aria-label'],'Verificação dos módulos locais');
});

test('eight extra local diagnostics are registered, bounded and exportable', () => {
  const storage={getItem(){return null;},setItem(){},removeItem(){}};
  const events={};let requests=0;
  const css=fs.readFileSync('overrides/bx-hen-site/compatibility.css','utf8');
  const page=testPage(storage,'Mozilla (PlayStation 4/14.04)',true,(win,nav)=>{
    win.addEventListener=(k,cb)=>{events[k]=cb;};
    win.setTimeout=()=>1;win.clearTimeout=()=>{};
    win.XMLHttpRequest=function(){this.open=(method,url)=>{assert.equal(method,'GET');assert.equal(url,'./compatibility.css');requests++;};
      this.send=(body)=>{assert.equal(body,null);this.readyState=4;this.status=200;this.responseText=css;this.onreadystatechange();};};
    nav.getGamepads=()=>[{buttons:[{pressed:true},{pressed:false}]}];
  });
  const actions=page.section.children[1].children[1].children;
  const field=actions.find(x=>x.id==='bx-compat-module');
  const open=id=>{field.value=id;actions.find(x=>x.textContent==='Abrir módulo local').onclick();return page.report.value;};
  assert.match(open('performance'),/100 operações JSON: 100 concluídas/);
  events.error({message:'private data'});events.unhandledrejection();
  assert.match(open('errors'),/Eventos JavaScript: 1/);
  assert.doesNotMatch(page.report.value,/private data/);
  assert.match(open('network'),/HTTP 200/);
  assert.match(open('integrity'),/impressão de referência coincide/);
  assert.equal(requests,2);
  assert.match(open('versions'),/Firmware informado: 14.04/);
  assert.match(open('updates'),/nexHEN v1.00/);
  assert.match(open('controls'),/Botões pressionados nesta amostra: 1/);
  const report=JSON.parse(open('advanced'));
  assert.equal(Object.keys(report.modules).length,7);
  assert.equal(report.errors.javascript,1);
  actions.find(x=>x.textContent==='Limpar resultados').onclick();
  const cleared=JSON.parse(open('advanced'));
  assert.equal(Object.keys(cleared.modules).length,0);
  assert.equal(cleared.errors.javascript,0);
});
test('optional advanced APIs fail gracefully on older browsers',()=>{
  const storage={getItem(){return null;},setItem(){},removeItem(){}};
  const page=testPage(storage,'Browser test',true);
  const actions=page.section.children[1].children[1].children;
  const field=actions.find(x=>x.id==='bx-compat-module');
  for(const id of ['network','integrity','controls']){
    field.value=id;actions.find(x=>x.textContent==='Abrir módulo local').onclick();
    assert.match(page.report.value,/API indisponível/);
  }
});
