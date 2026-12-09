/* BX-HEN Compatibility Center: non-invasive local diagnostics.
   ES5 for older PS4 WebKit. Never accesses kernel, sends data, or executes payloads. */
(function () {
 'use strict';
 var last = null, history = [];
 function el(id) { return document.getElementById(id); }
 function add(p,t,c) { var x=document.createElement(t); if(c)x.className=c;p.appendChild(x);return x; }
 function set(x,t) { if(x)x.textContent=String(t); }
 function testStorage(kind) {
   var s,k='bx-hen-compatibility-probe-'+new Date().getTime()+'-'+Math.random().toString(36).slice(2),wrote=false;
   try {s=window[kind];if(!s)return 'indisponível';
     if(s.getItem(k)!==null)return 'bloqueado';
     s.setItem(k,'ok');wrote=true;
     return s.getItem(k)==='ok'?'operacional':'falhou';
   } catch(e) {return 'bloqueado';}
   finally {if(wrote){try{s.removeItem(k);}catch(ignore){}}}
 }
 function testCanvas() {
   try{var c=document.createElement('canvas');return typeof c.getContext==='function'&&!!c.getContext('2d')?'operacional':'indisponível';}
   catch(e){return 'bloqueado';}
 }
 function testWebGL() {
   try{var c=document.createElement('canvas');if(typeof c.getContext!=='function')return 'indisponível';return (c.getContext('webgl')||c.getContext('experimental-webgl'))?'disponível':'indisponível';}
   catch(e){return 'bloqueado';}
 }
 function testReportInterface() {
   try {
     var sample={kind:'diagnostico-local',results:[['Interface','ação e informação']]};
     var box=document.createElement('div'), field=document.createElement('textarea');
     field.value=JSON.stringify(sample);
     box.appendChild(field);
     var restored=JSON.parse(field.value);
     var label=document.createElement('span');
     set(label,restored.results[0][1]);
     box.appendChild(label);
     return restored.kind===sample.kind&&restored.results[0][0]==='Interface'&&label.textContent===sample.results[0][1]?'operacional (amostra local)':'falhou';
   } catch(e) {return 'falhou ou API indisponível';}
 }
 function renderResults(items,query) {
   var results=el('bx-compat-results'),count=0;
   if(!results)return count;
   query=String(query||'').toLowerCase().replace(/^\s+|\s+$/g,'');
   while(results.firstChild)results.removeChild(results.firstChild);
   for(var i=0;i<items.length;i++){
     if(query&&(items[i][0]+' '+items[i][1]).toLowerCase().indexOf(query)===-1)continue;
     var r=add(results,'div','bx-compat-row');
     set(add(r,'span'),items[i][0]);set(add(r,'strong'),items[i][1]);count++;
   }
   return count;
 }
 function filterResults() {
   var field=el('bx-compat-filter');
   if(!last||!field){set(el('bx-compat-status'),'Execute os testes locais antes de pesquisar.');return;}
   var count=renderResults(last.results,field.value);
   set(el('bx-compat-status'),count+' de '+last.results.length+' resultados exibidos. O relatório completo permanece disponível.');
 }
 function run() {
   var ua=navigator.userAgent||'', ps4=ua.indexOf('PlayStation 4')!==-1, fw='Não informado';
   var m=ua.match(/PlayStation 4[\/ ]([0-9]{1,2}\.[0-9]{2})(?=$|[); \/])/);
   if(m)fw=m[1];
   var items=[
     ['Plataforma',ps4?'PS4':'Navegador externo'],
     ['Firmware informado',fw],
     ['Alvo 13.53',fw==='13.53'?'corresponde':'não confirmado'],
     ['Firmware 14.04',fw==='14.04'?'reconhecido (informativo); desbloqueio não validado':'não identificado nesta sessão'],
     ['localStorage',testStorage('localStorage')],
     ['sessionStorage',testStorage('sessionStorage')],
     ['Canvas 2D',testCanvas()],
     ['WebGL',testWebGL()],
     ['Cache offline',typeof window.applicationCache!=='undefined'?'API presente':'indisponível'],
     ['WebAssembly',typeof window.WebAssembly!=='undefined'?'API presente':'indisponível'],
     ['IndexedDB (API, indicativo)',(typeof window.indexedDB!=='undefined'&&window.indexedDB!==null)?'API presente (uso não testado)':'API indisponível'],
     ['Performance (API, indicativo)',(function(){try{var p=window.performance;return p&&typeof p.now==='function'?'relógio de alta resolução disponível (não medido)':p?'API presente, sem relógio de alta resolução':'API indisponível';}catch(e){return 'consulta bloqueada';}})()],
     ['Cópia de relatório (API, indicativo)',(function(){try{return typeof document.queryCommandSupported==='function'?(document.queryCommandSupported('copy')?'comando de cópia indicado como suportado (não testado)':'comando de cópia não indicado como suportado'):'verificação de suporte indisponível';}catch(e){return 'consulta de suporte bloqueada';}})()],
     ['JSON (relatórios locais)',(function(){try{return typeof JSON!=='undefined'&&typeof JSON.stringify==='function'&&typeof JSON.parse==='function'&&JSON.parse(JSON.stringify({teste:1})).teste===1?'operacional':'indisponível';}catch(e){return 'falhou';}})()],
     ['Fetch (API, indicativo)',(function(){try{return typeof window.fetch==='function'?'API disponível (rede não testada)':'API indisponível';}catch(e){return 'consulta bloqueada';}})()],
     ['XMLHttpRequest (API, indicativo)',(function(){try{return typeof window.XMLHttpRequest==='function'?'API disponível (rede não testada)':'API indisponível';}catch(e){return 'consulta bloqueada';}})()],
     ['Eventos DOM (API, indicativo)',(function(){try{return typeof document.addEventListener==='function'&&typeof document.removeEventListener==='function'?'APIs disponíveis (eventos não disparados)':'APIs indisponíveis';}catch(e){return 'consulta bloqueada';}})()],
     ['Seleção de texto (API, indicativo)',(function(){try{var t=document.createElement('textarea');return typeof t.select==='function'?'API disponível (seleção não executada)':'API indisponível';}catch(e){return 'consulta bloqueada';}})()],
     ['Download HTML (indicativo)',('download' in document.createElement('a'))?'atributo suportado':'atributo não detectado'],
     ['Autoteste de interface e relatório (local)',testReportInterface()],
     ['HTTPS',location.protocol==='https:'?'sim':'não'],
     ['Estado de carregamento (indicativo)',typeof document.readyState==='string'?document.readyState:'não informado'],
     ['Histórico HTML5 (API, indicativo)',(window.history&&typeof window.history.pushState==='function'&&typeof window.history.replaceState==='function')?'APIs presentes (navegação não testada)':'APIs indisponíveis'],
     ['Fuso horário (UTC, indicativo)',(function(){var offset=new Date().getTimezoneOffset();if(typeof offset!=='number'||!isFinite(offset))return 'não informado';var sign=offset<=0?'+':'-';var abs=Math.abs(offset);return 'UTC'+sign+('0'+Math.floor(abs/60)).slice(-2)+':'+('0'+(abs%60)).slice(-2);})()],
     ['Idioma do navegador',navigator.language||navigator.userLanguage||'não informado'],
     ['Estado de rede (indicativo)',typeof navigator.onLine==='boolean'?(navigator.onLine?'navegador indica online':'navegador indica offline'):'não informado'],
     ['Viewport (CSS px)',(document.documentElement.clientWidth||0)+' x '+(document.documentElement.clientHeight||0)],
     ['Tela (CSS px)',(window.screen&&screen.width||0)+' x '+(window.screen&&screen.height||0)],
     ['Escala de pixels',typeof window.devicePixelRatio==='number'?String(window.devicePixelRatio):'não informada'],
     ['Orientação do viewport (indicativo)',(function(){var w=document.documentElement.clientWidth||0,h=document.documentElement.clientHeight||0;return !w||!h?'não informada':w>h?'paisagem':h>w?'retrato':'quadrado';})()],
     ['Navegação por teclado (API, indicativo)',(function(){try{return typeof window.KeyboardEvent==='function'?'API presente (entrada não testada)':'API não detectada';}catch(e){return 'consulta bloqueada';}})()],
     ['Entrada por toque',('ontouchstart' in window)?'API detectada':'API não detectada'],
     ['Cookies (configuração)',typeof navigator.cookieEnabled==='boolean'?(navigator.cookieEnabled?'habilitados (indicativo)':'desabilitados (indicativo)'):'não informado'],
     ['Foco da janela',typeof document.hasFocus==='function'?(document.hasFocus()?'janela com foco':'janela sem foco'):'API indisponível'],
     ['Visibilidade da página',typeof document.visibilityState==='string'?(document.visibilityState==='visible'?'visível':document.visibilityState==='hidden'?'em segundo plano':'estado: '+document.visibilityState):'API indisponível'],
     ['Preferência por movimento reduzido',(function(){try{return typeof window.matchMedia==='function'?(window.matchMedia('(prefers-reduced-motion: reduce)').matches?'ativada':'não ativada ou não suportada'):'API indisponível';}catch(e){return 'consulta indisponível';}})()],
     ['Desbloqueio BX-HEN','não implementado'],
     ['nexHEN (referência documental)','v1.00 (08/12/2026); firmware 14.04 declarado pelo autor; não integrado nem validado no BX-HEN'],
     ['DeadHEN (referência documental)','V1.0.0; build declarada para 14.02; ItsSploited-IDntUseModz; não integrado nem validado no PS4'],
     ['PhantomHEN (referência documental)','V3 / HEN 184; firmware 14.02 declarado por idntusemodz; não integrado nem validado no PS4'],
     ['PhantomHEN (base anterior)','ZIP PS4HEN v2.2.0 BETA: faixa 5.05 a 12.02 declarada; distinta da V3'],
     ['DeadHEN (validação 13.52)','suporte ao 13.52 não confirmado pelo README; inicialização física do 14.02 não verificada pelo autor'],
     ['PhantomHEN em 13.52','Não integrado no BX-HEN; compatibilidade não confirmada neste projeto. O perfil 13.52 indica apenas roteamento estático; execução no PS4 não verificada'],
     ['Licenças de terceiros','Akatsuki: AGPL-3.0 ou posterior; licenças integrais não verificadas; licença do repositório PhantomHEN V3 não identificada'],
     ['Licenças PS4 HEN Plugins','MIT na raiz; componentes de servidor sob GPL-3.0 ou posterior; nenhum código externo importado'],
     ['GoldHEN ativo','não verificável pela página']
   ];
   last={project:'BX-HEN',module:'Compatibility Center 0.1',timestamp:new Date().toISOString(),scope:'diagnóstico local, não é teste de jailbreak',results:items};
   history.push(last);if(history.length>5)history.shift();
   var previousReport=el('bx-compat-report');
   if(previousReport){previousReport.value='';previousReport.style.display='none';previousReport.setAttribute('aria-label','Relatório JSON local');}
   var filter=el('bx-compat-filter');if(filter)filter.value='';
   renderResults(items,'');
   set(el('bx-compat-status'),'Diagnóstico executado localmente. Nenhum dado enviado.');
   return last;
 }
 function showLocalReport(lines,label,message) {
   var area=el('bx-compat-report');
   if(!area)return;
   area.value=lines.join('\n');area.style.display='block';
   area.setAttribute('aria-label',label);
   set(el('bx-compat-status'),message);
 }
 function showHistory() {
   if(!history.length){set(el('bx-compat-status'),'Nenhum diagnóstico nesta sessão.');return;}
   var lines=['BX-HEN — Histórico desta sessão','Somente memória da página; nenhum dado enviado.',''];
   for(var i=0;i<history.length;i++)lines.push((i+1)+'. '+history[i].timestamp+' — '+history[i].results.length+' verificações');
   showLocalReport(lines,'Histórico local','Histórico dos últimos '+history.length+' diagnósticos (máximo de 5).');
 }
 function compareHistory() {
   if(history.length<2){set(el('bx-compat-status'),'Execute pelo menos dois diagnósticos para comparar.');return;}
   var before=history[history.length-2],after=history[history.length-1];
   var lines=['BX-HEN — Comparação local','Anterior: '+before.timestamp,'Atual: '+after.timestamp,''],changed=0,i,j,old;
   for(i=0;i<after.results.length;i++){
     old=null;
     for(j=0;j<before.results.length;j++)if(before.results[j][0]===after.results[i][0]){old=before.results[j][1];break;}
     if(old!==after.results[i][1]){
       changed++;
       lines.push(after.results[i][0]+': '+(old===null?'não registrado':old)+' → '+after.results[i][1]);
     }
   }
   if(!changed)lines.push('Nenhuma diferença entre os resultados.');
   showLocalReport(lines,'Comparação de diagnósticos',changed+' resultado(s) diferente(s). Isso não confirma falha ou suporte ao console.');
 }
 function exportSession() {
   if(!history.length){set(el('bx-compat-status'),'Nenhum diagnóstico nesta sessão.');return;}
   try {
     var data={project:'BX-HEN',scope:'histórico local da página; não verifica desbloqueio',reports:history};
     showLocalReport([JSON.stringify(data,null,2)],'Histórico JSON local','Histórico JSON disponível para cópia manual. Nenhum dado enviado.');
   } catch(e){set(el('bx-compat-status'),'Não foi possível gerar o histórico JSON.');}
 }
 function showReferences() {
   showLocalReport([
     'BX-HEN — Referências e licenças',
     'Consulta documental; nenhum código ou binário externo importado.',
     '',
     'Akatsuki: AGPL-3.0 ou posterior; painel e autenticação dependem de servidor Python.',
     'PhantomHEN V3: licença não identificada; execução não validada pelo BX-HEN.',
     'PhantomHEN-Webkit: repositório distinto; documentação declara 14.00 e 14.02; licença não identificada; execução não validada pelo BX-HEN.',
     'DeadHEN: licenças dos componentes não verificadas integralmente.',
     'PS4 HEN Plugins: MIT na raiz; componente de servidor GPL-3.0 ou posterior.',
     'nexHEN v1.00 (ItsJokerZz, 08/12/2026): GPL-3.0 ou posterior. A documentação menciona monitoramento de FPS, CPU, memória e temperaturas; esses recursos nativos não estão disponíveis neste diagnóstico de navegador.',
     'A declaração documental de firmware 14.04 não comprova desbloqueio nem funcionamento no BX-HEN. Fonte: README e publicação v1.00 do projeto ItsJokerZz/nexHEN.',
     '',
     'Estas referências não representam componentes instalados, nem confirmação de compatibilidade.'
   ],'Referências e licenças','Informações documentais; nenhum componente executado.');
 }
 function formatText(data) {
   var lines=[data.project+' — '+data.module,'Data: '+data.timestamp,'Escopo: '+data.scope,''];
   for(var i=0;i<data.results.length;i++)lines.push(data.results[i][0]+': '+data.results[i][1]);
   return lines.join('\n');
 }
 function copy(format) {
   var data=last||run(),area=el('bx-compat-report');
   if(!area)return;
   var txt=format==='txt',copied=false;
   try {
     area.value=txt?formatText(data):JSON.stringify(data,null,2);
   } catch(e) {
     set(el('bx-compat-status'),'Não foi possível gerar o relatório.');
     return;
   }
   area.style.display='block';
   area.setAttribute('aria-label',txt?'Relatório TXT local':'Relatório JSON local');
   try{area.focus();area.select();copied=document.execCommand('copy');}catch(e){}
   set(el('bx-compat-status'),copied?'Relatório copiado; também disponível no campo abaixo.':'Relatório disponível no campo abaixo para cópia manual.');
 }
 function reset(){
   last=null;history=[];var filter=el('bx-compat-filter');if(filter)filter.value='';var r=el('bx-compat-results');if(r)while(r.firstChild)r.removeChild(r.firstChild);
   var area=el('bx-compat-report');if(area){area.value='';area.style.display='none';}
   set(el('bx-compat-status'),'Resultados e histórico desta sessão limpos. Testes de armazenamento usam somente chave temporária.');
 }
 function localModules(){
   return [
     {id:'diagnostics',label:'Diagnósticos locais',action:run},
     {id:'json',label:'Relatório JSON',action:function(){copy('json');}},
     {id:'text',label:'Relatório TXT',action:function(){copy('txt');}},
     {id:'history',label:'Histórico local',action:showHistory},
     {id:'compare',label:'Comparar diagnósticos',action:compareHistory},
     {id:'session',label:'Histórico JSON',action:exportSession},
     {id:'references',label:'Referências e licenças',action:showReferences}
   ];
 }
 function selectLocalModule(id){
   var list=localModules();
   for(var i=0;i<list.length;i++){
     if(list[i].id===id){
       try{list[i].action();}catch(e){set(el('bx-compat-status'),'Não foi possível executar o módulo local selecionado.');}
       return;
     }
   }
   set(el('bx-compat-status'),'Selecione um módulo local válido.');
 }
 function verifyLocalModules(){
   var list=localModules(),seen={},valid=0,lines=['BX-HEN — Verificação dos módulos do painel','Verificação estrutural de controles locais; não testa binários ou carregadores HEN.',''];
   for(var i=0;i<list.length;i++){
     var m=list[i],ok=typeof m.action==='function'&&typeof m.id==='string'&&!!m.id&&typeof m.label==='string'&&!!m.label&&!Object.prototype.hasOwnProperty.call(seen,m.id);
     seen[m.id]=true;
     if(ok)valid++;
     lines.push(m.label+': '+(ok?'registro válido':'registro inválido'));
   }
   showLocalReport(lines,'Verificação dos módulos locais',valid+' de '+list.length+' registros locais válidos. Nenhum carregador testado.');
 }
 function init(){
   var main=document.querySelector('main.main');if(!main||el('bx-compat'))return;
   var sec=add(main,'section','panel bx-compat');sec.id='bx-compat';
   set(add(sec,'div','box-title'),'▣ BX-HEN — Centro de Compatibilidade');
   var body=add(sec,'div','inner');
   set(add(body,'p','bx-alert'),'Verifica capacidades do navegador e a versão informada no User-Agent. Não confirma a execução de HEN nem o suporte a jailbreak.');
   var actions=add(body,'div','bx-compat-actions');
   var start=add(actions,'button','bx-mini');start.type='button';set(start,'Executar testes locais');start.onclick=run;
   var cp=add(actions,'button','bx-mini');cp.type='button';set(cp,'Copiar relatório JSON');cp.onclick=copy;
   var txt=add(actions,'button','bx-mini');txt.type='button';set(txt,'Copiar relatório TXT');txt.onclick=function(){copy('txt');};
   var hist=add(actions,'button','bx-mini');hist.type='button';set(hist,'Histórico local');hist.onclick=showHistory;
   var compare=add(actions,'button','bx-mini');compare.type='button';set(compare,'Comparar diagnósticos');compare.onclick=compareHistory;
   var session=add(actions,'button','bx-mini');session.type='button';set(session,'Histórico JSON');session.onclick=exportSession;
   var refs=add(actions,'button','bx-mini');refs.type='button';set(refs,'Referências e licenças');refs.onclick=showReferences;
   var clear=add(actions,'button','bx-mini');clear.type='button';set(clear,'Limpar resultados');clear.onclick=reset;
   var filter=add(actions,'input','bx-mini');filter.id='bx-compat-filter';filter.type='text';filter.value='';filter.maxLength=100;filter.setAttribute('placeholder','Pesquisar resultados');filter.setAttribute('aria-label','Pesquisar resultados locais');filter.oninput=filterResults;filter.onchange=filterResults;
   var moduleSelect=add(actions,'select','bx-mini');moduleSelect.id='bx-compat-module';moduleSelect.setAttribute('aria-label','Selecionar módulo local');
   var empty=add(moduleSelect,'option');empty.value='';set(empty,'Selecionar módulo local');
   var modules=localModules();
   for(var i=0;i<modules.length;i++){var option=add(moduleSelect,'option');option.value=modules[i].id;set(option,modules[i].label);}
   moduleSelect.value='';
   var execute=add(actions,'button','bx-mini');execute.type='button';set(execute,'Abrir módulo local');execute.onclick=function(){selectLocalModule(moduleSelect.value);};
   var verify=add(actions,'button','bx-mini');verify.type='button';set(verify,'Verificar módulos locais');verify.onclick=verifyLocalModules;
   var status=add(body,'p','bx-alert');status.id='bx-compat-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');set(status,'Pronto para executar os testes.');
   var results=add(body,'div','bx-compat-results');results.id='bx-compat-results';results.setAttribute('role','region');results.setAttribute('aria-label','Resultados dos diagnósticos locais');
   var area=add(body,'textarea','bx-compat-report');area.id='bx-compat-report';area.readOnly=true;area.setAttribute('aria-label','Relatório JSON local');
   var before=el('diagnostics');if(before&&before.parentNode===main)main.insertBefore(sec,before);
   var nav=document.querySelector('.sidebar');
   if(nav){var a=add(nav,'a','side-link');a.href='#bx-compat';set(a,'◉ Compatibilidade');}
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,false);else init();
})();
