// BX-HEN lifecycle diagnostics: browser-only behavior tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('overrides/bx-hen-site/lifecycle.js', 'utf8');

function makePage() {
  const windowEvents = {};
  const documentEvents = {};
  const ids = {};
  function node(tag) {
    return {
      tagName: tag, children: [], attributes: {}, style: {}, value: '', textContent: '',
      appendChild(child) { child.parentNode = this; this.children.push(child); if (child.id) ids[child.id] = child; return child; },
      setAttribute(key, value) { this.attributes[key] = value; },
      focus() {}, select() {},
    };
  }
  const main = node('main'); main.className = 'main';
  const document = {
    readyState: 'complete', visibilityState: 'visible',
    querySelector(selector) { return selector === 'main.main' ? main : null; },
    getElementById(id) {\n      function find(parent) {\n        if (parent.id === id) return parent;\n        for (const child of parent.children) { const match = find(child); if (match) return match; }\n        return null;\n      }\n      return find(main);\n    },
    createElement: node,
    addEventListener(name, callback) { documentEvents[name] = callback; },
  };
  const window = { addEventListener(name, callback) { windowEvents[name] = callback; } };
  const navigator = { onLine: true };
  vm.runInNewContext(source, { window, document, navigator, Date, JSON }, { filename: 'lifecycle.js', timeout: 1000 });
  return { main, ids, windowEvents, documentEvents, navigator, document };
}

test('registers read-only lifecycle listeners and creates one diagnostic panel', () => {
  const page = makePage();
  assert.ok(page.document.getElementById('bx-lifecycle-monitor'));
  assert.equal(page.main.children.length, 1);
  for (const name of ['pageshow', 'pagehide', 'focus', 'blur', 'online', 'offline']) {
    assert.equal(typeof page.windowEvents[name], 'function', name);
  }
  assert.equal(typeof page.documentEvents.visibilitychange, 'function');
});

test('records BFCache restoration and exports bounded local JSON', () => {
  const page = makePage();
  page.windowEvents.pageshow({ persisted: true });
  const area = page.document.getElementById('bx-lifecycle-report');
  const buttons = page.document.getElementById('bx-lifecycle-monitor').children[1].children[1].children;
  const jsonButton = buttons.find(x => x.textContent === 'Exportar JSON');
  jsonButton.onclick();
  const report = JSON.parse(area.value);
  assert.equal(report.project, 'BX-HEN');
  assert.equal(report.persisted, false);
  assert.ok(report.events.some(x => x.event === 'pageshow' && x.bfcachePersisted === true));
  assert.match(page.document.getElementById('bx-lifecycle-monitor').children[1].children[3].textContent, /Nenhum dado foi enviado/);
});

test('clears session history and contains no persistent storage or network writes', () => {
  const page = makePage();
  page.windowEvents.offline();
  const buttons = page.document.getElementById('bx-lifecycle-monitor').children[1].children[1].children;
  buttons.find(x => x.textContent === 'Limpar histórico').onclick();
  assert.equal(page.document.getElementById('bx-lifecycle-report').value, '');
  assert.match(page.document.getElementById('bx-lifecycle-monitor').children[1].children[3].textContent, /0 evento/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|fetch\s*\(|XMLHttpRequest|WebSocket/);
});
