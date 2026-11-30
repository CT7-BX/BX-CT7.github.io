// Browser selection only: never runs an exploit or payload.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');

function host(firmware) {
  const local = {}, session = {}, nodes = {}, visible = {}, messages = [];
  const user = { currentJbFlavor: 'GoldHEN', ps4Fw: firmware, blockJailbreak: true };
  const context = vm.createContext({
    user, commonMax: 13.00, devMode: false,
    navigator: { userAgent: 'Mozilla/5.0 (PlayStation 4/' + firmware + ') AppleWebKit/605.1.15' },
    document: {
      getElementById(id) { return nodes[id] || (nodes[id] = { id }); },
      querySelector(q) { return nodes[q] || (nodes[q] = { checked: false }); },
      querySelectorAll() { return []; }
    },
    storage: {
      set(k, v) { local[k] = v; }, getString(k, d) { return Object.hasOwn(local, k) ? local[k] : d; },
      session: { set(k, v) { session[k] = v; }, getString(k, d) { return Object.hasOwn(session, k) ? session[k] : d; },
        remove(k) { delete session[k]; } }
    },
    toggleVisibility(id, v) { visible[id] = v; },
    alert(s) { messages.push(s); }, confirm() { return true; }
  });
  for (const name of ['firmware.js', 'HENs.js']) vm.runInContext(fs.readFileSync('dist/includes/js/' + name, 'utf8'), context, { timeout: 1000 });
  return { context, user, local, session, nodes, visible, messages };
}

test('refreshed HEN cohort matches pinned inventory and every offline manifest', () => {
  const metadata = JSON.parse(fs.readFileSync('dist/hen-updates.json'));
  assert.equal(metadata.revision, 'bb5b65b8b7935f91a61516f06dbddb9f07674cd6');
  assert.equal(metadata.physical_ps4_tested, false);
  const hashes = {
    'HEN/PS4HEN.bin': '44af7f94709355bc5c7b9cef78e83d83583d04be6b151d5f4eec683d4163fffb',
    'HEN/nexHEN-ps4.elf': 'b8d9818a00cd3c7b6e872ca5c719e9db4d357cc840eb1db9a2d6d459c43afcdb',
    'HEN/goldhen_v2.4b18.13.bin': '3425aa7f14ce6c354007270bed2704267b6f5bae4a3a22501e9040bb9fb39f55',
    'Bins/elfldr.bin': '10ea25ab188d05657db643a607e961a7054868bd5dfa394001b557ba93780cee',
    'Bins/elfldr.elf': '0698bfca96e72a01495400b040018a294ff4de6053e89a70fa98dd1262a40bc6'
  };
  assert.equal(Object.keys(metadata.files).length, 5);
  for (const [name, hash] of Object.entries(hashes)) {
    const path = 'includes/payloads/' + name, raw = fs.readFileSync('dist/' + path);
    assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), hash, path);
    assert.equal(metadata.files[path].sha256, hash);
    assert.equal(metadata.files[path].size, raw.length);
  }
  for (const name of fs.readdirSync('dist/includes/caches/manifest').filter(s => s.endsWith('.manifest'))) {
    assert.ok(fs.readFileSync('dist/includes/caches/manifest/' + name, 'utf8').split('\n').includes('../../../hen-updates.json'), name);
  }
  assert.equal(fs.existsSync('dist/.bx-hen-refresh'), false);
});

test('PS4HEN is selectable on recognized 13.52 and keeps the isolated 14.02 route', () => {
  for (const [fw, file] of [['13.52', 'PS4HEN.bin'], ['14.02', 'PS4HEN_fw1402.bin']]) {
    const h = host(fw);
    h.context.saveJbFlavor('hen', 'PS4HEN');
    h.context.updateHenFlavorVisibility(fw);
    assert.equal(h.user.currentJbFlavor, 'PS4HEN');
    assert.equal(h.session.payload_path, './includes/payloads/HEN/' + file);
    assert.equal(h.visible['PS4HEN-label-initial'], true);
    assert.equal(h.nodes['input[name="hen"][value="PS4HEN"]'].disabled, false);
  }
});

test('unsupported firmware cannot select or launch HEN and all native callers respect rejection', () => {
  for (const fw of ['4.50', '13.53', '14.01', '14.03']) {
    for (const flavor of ['GoldHEN', 'PS4HEN', 'nexHEN', 'PhantomHEN1352', 'PhantomHENV3', 'PhantomHENWebkit']) {
      const h = host(fw);
      h.user.currentJbFlavor = flavor;
      h.session.payload_path = './includes/payloads/HEN/stale.bin';
      assert.equal(h.context.chooseHEN(), false);
      assert.equal(h.user.blockJailbreak, false);
      assert.equal(h.session.payload_path, undefined);
      assert.equal(h.context.bxHenSupported(flavor), false);
    }
  }
  for (const [name, expected] of [['events.js', 2], ['jailbreak.js', 1], ['jailbreak-legacy.js', 1]]) {
    const text = fs.readFileSync('dist/includes/js/' + name, 'utf8');
    assert.equal((text.match(/if \(chooseHEN\(\) === false\) return;/g) || []).length, expected, name);
    assert.equal(/^\s*chooseHEN\(\);/m.test(text), false, name);
  }
});

test('legacy 4.55 and 4.74 retain dedicated PS4HEN fallback binaries', () => {
  for (const [fw, file] of [['4.55', 'PS4HEN-455.bin'], ['4.74', 'PS4HEN-474.bin']]) {
    const h = host(fw);
    assert.notEqual(h.context.chooseHEN(), false);
    assert.equal(h.user.currentJbFlavor, 'PS4HEN');
    assert.equal(h.session.payload_path, './includes/payloads/HEN/' + file);
    assert.equal(h.context.bxHenSupported('nexHEN'), false);
  }
});

test('GoldHEN .13 is accepted on 13.52 and corrupt version keys are normalized', () => {
  const h = host('13.52');
  h.context.setGoldHENVer('GHv2.4b18.13');
  assert.equal(h.local.GHVer, 'GHv2.4b18.13');
  assert.equal(h.session.payload_path, './includes/payloads/HEN/goldhen_v2.4b18.13.bin');
  for (const value of ['constructor', '__proto__', 'toString', 'missing']) {
    h.local.GHVer = value;
    h.context.loadGoldHENVer();
    assert.equal(h.local.GHVer, h.context.GOLDHEN_DEFAULT);
    assert.equal(h.session.payload_path, './includes/payloads/HEN/goldhen_v2.4b18.14.bin');
  }
});

test('GoldHEN preference changes preserve another selected HEN or explicit custom payload', () => {
  for (const [flavor, path] of [
    ['PhantomHEN1352', './includes/payloads/HEN/phantomhen-bx-1352.bin'],
    ['nexHEN', './includes/payloads/HEN/nexHEN-ps4.elf'],
    ['PS4HEN', './includes/payloads/HEN/PS4HEN.bin'],
    ['GoldHEN', './custom.bin']
  ]) {
    const h = host('13.52');
    h.user.currentJbFlavor = flavor;
    h.session.payload_path = path;
    h.context.setGoldHENVer('GHv2.4b18.13');
    assert.equal(h.session.payload_path, path);
    h.context.loadGoldHENVer();
    assert.equal(h.session.payload_path, path);
    assert.equal(h.user.currentJbFlavor, flavor);
  }
});
