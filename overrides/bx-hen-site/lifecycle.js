/* BX-HEN Session Lifecycle Monitor.
 * ES5-only, read-only browser diagnostics. No kernel, payload, loader or system access.
 * Stores events only in this page's memory; never persists or transmits them.
 */
(function () {
  'use strict';
  var LIMIT = 40, events = [], root, output, statusNode, started = false;
  function byId(id) { return document.getElementById(id); }
  function add(parent, tag, cls, value) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (typeof value === 'string') node.textContent = value;
    parent.appendChild(node);
    return node;
  }
  function snapshot(type, persisted) {
    var item = {
      event: type,
      time: new Date().toISOString(),
      visibility: typeof document.visibilityState === 'string' ? document.visibilityState : 'indisponível',
      online: typeof navigator.onLine === 'boolean' ? navigator.onLine : null,
      readyState: document.readyState || 'indisponível',
      bfcachePersisted: typeof persisted === 'boolean' ? persisted : null
    };
    events.push(item);
    if (events.length > LIMIT) events.shift();
    render();
  }
  function report() {
    return {
      project: 'BX-HEN',
      module: 'Session Lifecycle Monitor',
      scope: 'eventos locais do navegador; não comprova compatibilidade de jailbreak',
      persisted: false,
      events: events.slice(0)
    };
  }
  function render() {
    if (!output) return;
    var lines = [], i, e;
    for (i = 0; i < events.length; i++) {
      e = events[i];
      lines.push(e.time + ' | ' + e.event + ' | visibilidade=' + e.visibility +
        ' | online=' + (e.online === null ? 'não informado' : (e.online ? 'sim' : 'não')) +
        ' | BFCache=' + (e.bfcachePersisted === null ? 'não aplicável/não informado' : (e.bfcachePersisted ? 'restaurado' : 'não restaurado')));
    }
    output.value = lines.join('\n');
    if (statusNode) statusNode.textContent = events.length + ' evento(s) nesta página. Limite de ' + LIMIT + '; dados apenas em memória.';
  }
  function exportReport(format) {
    if (!output) return;
    var data = report();
    if (format === 'json') output.value = JSON.stringify(data, null, 2);
    else {
      var lines = ['BX-HEN — Diagnóstico do ciclo de vida', data.scope, 'Eventos: ' + events.length, ''];
      for (var i = 0; i < events.length; i++) {
        var e = events[i];
        lines.push(e.time + ' | ' + e.event + ' | visibility=' + e.visibility +
          ' | online=' + (e.online === null ? 'unknown' : e.online) +
          ' | BFCache=' + (e.bfcachePersisted === null ? 'n/a' : e.bfcachePersisted));
      }
      output.value = lines.join('\n');
    }
    if (statusNode) statusNode.textContent = 'Relatório preparado para seleção e cópia manual. Nenhum dado foi enviado.';
    output.focus();
    output.select();
  }
  function init() {
    var main = document.querySelector('main.main');
    if (!main || byId('bx-lifecycle-monitor')) return;
    root = add(main, 'section', 'panel');
    root.id = 'bx-lifecycle-monitor';
    add(root, 'div', 'box-title', '◷ Monitor do ciclo de vida da sessão');
    var body = add(root, 'div', 'inner');
    add(body, 'p', 'info', 'Registra retorno à página, visibilidade, foco e conectividade informada pelo navegador. Não acessa o sistema do PS4 nem executa código externo.');
    var actions = add(body, 'div', 'tools');
    var json = add(actions, 'button', 'action', 'Exportar JSON');
    var txt = add(actions, 'button', 'action', 'Preparar TXT');
    var clear = add(actions, 'button', 'action', 'Limpar histórico');
    json.type = txt.type = clear.type = 'button';
    output = add(body, 'textarea', 'report');
    output.id = 'bx-lifecycle-report';
    output.readOnly = true;
    output.setAttribute('aria-label', 'Relatório do ciclo de vida da sessão');
    statusNode = add(body, 'p', 'info');
    statusNode.setAttribute('role', 'status');
    statusNode.setAttribute('aria-live', 'polite');
    json.onclick = function () { exportReport('json'); };
    txt.onclick = function () { exportReport('txt'); };
    clear.onclick = function () { events = []; render(); output.value = ''; };
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('pageshow', function (event) { snapshot('pageshow', event && event.persisted); }, false);
      window.addEventListener('pagehide', function (event) { snapshot('pagehide', event && event.persisted); }, false);
      window.addEventListener('focus', function () { snapshot('focus'); }, false);
      window.addEventListener('blur', function () { snapshot('blur'); }, false);
      window.addEventListener('online', function () { snapshot('online'); }, false);
      window.addEventListener('offline', function () { snapshot('offline'); }, false);
    }
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', function () { snapshot('visibilitychange'); }, false);
    }
    snapshot('monitor-started');
    started = true;
  }
  if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', init, false);
  } else init();
})();
