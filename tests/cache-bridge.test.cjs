// Regression coverage for AppCache activation diagnostics on legacy WebKit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'overrides', 'cache-bridge.js'), 'utf8');
const revision = '0123456789abcdef0123456789abcdef01234567';

function runBridge(options) {
  const listeners = {};
  const messages = [];
  let reloads = 0;
  const cache = {
    status: options.status === undefined ? 3 : options.status,
    addEventListener(name, callback) { listeners[name] = callback; },
    update() {},
    swapCache() {
      if (options.swapError) throw options.swapError;
      this.status = 1;
    }
  };
  const window = {
    applicationCache: cache,
    location: { protocol: 'https:', host: 'ct7-bx.github.io', reload() { reloads += 1; } },
    parent: { postMessage(data, origin) { messages.push({data, origin}); } },
    addEventListener() {}
  };
  const document = { documentElement: { getAttribute() { return revision; } } };
  vm.runInNewContext(source, { window, document, Number, Object, Error, isFinite });
  return {listeners, messages, get reloads() { return reloads; }};
}

test('reports the original AppCache swap exception and status', () => {
  const result = runBridge({swapError: Object.assign(new Error('Invalid state'), {name: 'InvalidStateError'})});
  result.listeners.updateready();
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].data.type, 'CACHE_ERROR');
  assert.match(result.messages[0].data.reason, /InvalidStateError: Invalid state/);
  assert.match(result.messages[0].data.reason, /Estado AppCache: 3/);
});

test('keeps successful swap behavior and requests a reload', () => {
  const result = runBridge({});
  result.listeners.updateready();
  assert.equal(result.reloads, 1);
  assert.equal(result.messages[0].data.type, 'CACHE_CHECKING');
});
