// Run after build.py. Evaluates selection/UI code only; never executes a payload or exploit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');

function host(firmware = '13.52', accepted = true) {
  const local = {}, session = {}, nodes = {}, visible = {}, messages = [];
  const user = { currentJbFlavor: 'GoldHEN', ps4Fw: firmware };
  const context = vm.createContext({
    navigator: { userAgent: 'Mozilla/5.0 (PlayStation 4/' + firmware + ') AppleWebKit/605.1.15' },
    user, commonMax: 13.00, devMode: false,
    document: {
      getElementById(id) { return nodes[id] || (nodes[id] = { id }); },
      querySelector(selector) { return nodes[selector] || (nodes[selector] = { checked: false }); },
      querySelectorAll() { return []; }
    },
    storage: { set(k, v) { local[k] = v; }, getString(k, fallback) { return local[k] || fallback; },
      session: { set(k, v) { session[k] = v; } } },
    toggleVisibility(id, value) { visible[id] = value; },
    alert(message) { messages.push(message); }, confirm() { return accepted; }
  });
  for (const file of ['firmware.js', 'HENs.js']) {
    vm.runInContext(fs.readFileSync('dist/includes/js/' + file, 'utf8'), context, { timeout: 1000 });
  }
  return { context, user, local, session, nodes, visible, messages };
}

test('13.52 recognizes the existing Relapse chain and shows nexHEN', () => {
  const h = host();
  assert.equal(h.context.getPs4FwVersion(), '13.52');
  assert.equal(h.context.getDefaultChain('13.52'), h.context.EXPLOIT_CHAINS.RELAPSE);
  h.context.updateHenFlavorVisibility('13.52');
  assert.equal(h.visible['nexHEN-label-initial'], true);
  assert.equal(h.visible['nexHEN-label-exploit'], true);
});

test('confirmed nexHEN selection stores the ELF path and syncs the second selector', () => {
  const h = host();
  h.context.saveJbFlavor('hen', 'nexHEN');
  assert.equal(h.local.jailbreakFlavor, 'nexHEN');
  assert.equal(h.user.currentJbFlavor, 'nexHEN');
  assert.equal(h.session.payload_path, './includes/payloads/HEN/nexHEN-ps4.elf');
  assert.equal(h.nodes['input[name="hen2"][value="nexHEN"]'].checked, true);
});

test('canceling selection preserves GoldHEN and does not change payload path', () => {
  const h = host('13.52', false);
  h.context.saveJbFlavor('hen', 'nexHEN');
  assert.equal(h.user.currentJbFlavor, 'GoldHEN');
  assert.equal(h.session.payload_path, undefined);
});

test('unrecognized firmware is still rejected', () => {
  const h = host('13.53');
  h.context.saveJbFlavor('hen', 'nexHEN');
  assert.equal(h.user.currentJbFlavor, 'GoldHEN');
  assert.equal(h.session.payload_path, undefined);
  assert.equal(h.messages.length, 1);
});

test('published nexHEN and ELF loaders match the reviewed pinned bytes', () => {
  const hashes = {
    'HEN/nexHEN-ps4.elf': 'b8d9818a00cd3c7b6e872ca5c719e9db4d357cc840eb1db9a2d6d459c43afcdb',
    'Bins/elfldr.bin': '10ea25ab188d05657db643a607e961a7054868bd5dfa394001b557ba93780cee',
    'Bins/elfldr.elf': '0698bfca96e72a01495400b040018a294ff4de6053e89a70fa98dd1262a40bc6'
  };
  for (const [name, expected] of Object.entries(hashes)) {
    const data = fs.readFileSync('dist/includes/payloads/' + name);
    assert.equal(crypto.createHash('sha256').update(data).digest('hex'), expected, name);
    if (name.endsWith('.elf')) assert.equal(data.subarray(0, 4).toString('hex'), '7f454c46');
  }
  const manifest = fs.readFileSync('dist/includes/caches/manifest/1302-1352.manifest', 'utf8');
  const entries = manifest.split('CACHE:')[1].split('NETWORK:')[0].split('\n');
  for (const name of Object.keys(hashes)) assert.ok(entries.includes('../../../includes/payloads/' + name));
});

test('authorized PhantomHEN choices map to separate binaries only on declared firmware', () => {
  for (const [firmware, flavor, filename] of [
    ['13.52', 'PhantomHEN1352', 'phantomhen-bx-1352.bin'],
    ['14.00', 'PhantomHENWebkit', 'phantomhen-webkit.bin'],
    ['14.02', 'PhantomHENWebkit', 'phantomhen-webkit.bin'],
    ['14.02', 'PhantomHENV3', 'phantomhen-v3-1402.bin']
  ]) {
    const h = host(firmware);
    h.context.saveJbFlavor('hen', flavor);
    assert.equal(h.user.currentJbFlavor, flavor);
    assert.equal(h.local.jailbreakFlavor, flavor);
    assert.equal(h.session.payload_path, './includes/payloads/HEN/' + filename);
    assert.equal(h.nodes['input[name="hen2"][value="' + flavor + '"]'].checked, true);
    h.context.updateHenFlavorVisibility(firmware);
    assert.equal(h.visible[flavor + '-label-initial'], true);
    assert.equal(h.visible[flavor + '-label-exploit'], true);
    assert.equal(h.nodes['input[name="hen"][value="' + flavor + '"]'].disabled, false);
  }
});

test('unsupported new selections and persisted PhantomHEN preferences are handled safely', () => {
  for (const [firmware, flavor] of [
    ['13.53', 'PhantomHEN1352'], ['14.02', 'PhantomHEN1352'],
    ['14.00', 'PhantomHENV3'], ['13.52', 'PhantomHENWebkit'],
    ['14.01', 'PhantomHENWebkit'], ['14.03', 'PhantomHENV3']
  ]) {
    const h = host(firmware);
    h.context.saveJbFlavor('hen', flavor);
    assert.equal(h.user.currentJbFlavor, 'GoldHEN');
    assert.equal(h.session.payload_path, undefined);
    h.user.currentJbFlavor = flavor;
    h.context.loadJbFlavor();
    assert.equal(h.user.currentJbFlavor, 'GoldHEN');
    if (h.context.isFirmwareSupported(firmware)) assert.match(h.session.payload_path, /goldhen_/);
    else assert.equal(h.session.payload_path, undefined);
    h.context.updateHenFlavorVisibility(firmware);
    assert.equal(h.visible[flavor + '-label-initial'], true);
    assert.equal(h.nodes['input[name="hen"][value="' + flavor + '"]'].disabled, true);
  }
});

test('external browser initialization displays PhantomHEN choices with disabled controls', () => {
  const h = host();
  h.context.navigator.userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
  h.context.loadJbFlavor();
  for (const flavor of ['PhantomHENV3', 'PhantomHENWebkit', 'PhantomHEN1352']) {
    assert.equal(h.visible[flavor + '-label-initial'], true);
    assert.equal(h.nodes['input[name="hen"][value="' + flavor + '"]'].disabled, true);
    assert.equal(h.nodes['input[name="hen2"][value="' + flavor + '"]'].disabled, true);
  }
});

test('PhantomHEN packaged bytes and offline manifests match the authorized sources', () => {
  const expected = {
    'phantomhen-v3-1402.bin': '5d5f981a3350d87505bacb144e3c2e9cb8c531cc76c78374121a813f88208435',
    'phantomhen-webkit.bin': '651e7dd047b504fea2ac62cf0edf46bb4f0d0acf0bd0bf2f8fa57b19cd6e5a38'
  };
  for (const [name, hash] of Object.entries(expected)) {
    const data = fs.readFileSync('dist/includes/payloads/HEN/' + name);
    assert.equal(crypto.createHash('sha256').update(data).digest('hex'), hash);
    assert.ok(fs.readFileSync('dist/includes/caches/manifest/1402.manifest', 'utf8')
      .split('\n').includes('../../../includes/payloads/HEN/' + name));
  }
  const manifest1400 = fs.readFileSync('dist/includes/caches/manifest/1400.manifest', 'utf8');
  assert.ok(manifest1400.split('\n').includes('../../../includes/payloads/HEN/phantomhen-webkit.bin'));
  assert.ok(!manifest1400.includes('phantomhen-v3-1402.bin'));
  const html = fs.readFileSync('dist/index.html', 'utf8');
  const selectionHash = crypto.createHash('sha256')
    .update(fs.readFileSync('dist/includes/js/HENs.js')).digest('hex').slice(0, 16);
  assert.ok(html.includes('includes/js/HENs.js?bxv=' + selectionHash));
  for (const id of ['PhantomHENV3', 'PhantomHENWebkit', 'PhantomHEN1352']) {
    assert.equal((html.match(new RegExp('value="' + id + '"', 'g')) || []).length, 2);
  }
  const h = host('14.02');
  h.context.saveJbFlavor('hen', 'PhantomHENV3');
  h.context.saveJbFlavor('hen2', 'GoldHEN');
  assert.equal(h.user.currentJbFlavor, 'GoldHEN');
  assert.match(h.session.payload_path, /goldhen_/);
});


test('PhantomHEN 13.52 offline bytes match the compiled native manifest', () => {
  const native = JSON.parse(fs.readFileSync('native-phantomhen/artifacts/manifest.json', 'utf8'));
  const payload = fs.readFileSync('dist/includes/payloads/HEN/phantomhen-bx-1352.bin');
  assert.equal(payload.length, native.size);
  assert.equal(crypto.createHash('sha256').update(payload).digest('hex'), native.sha256);
  const manifest = fs.readFileSync('dist/includes/caches/manifest/1302-1352.manifest', 'utf8');
  assert.ok(manifest.split('\n').includes('../../../includes/payloads/HEN/phantomhen-bx-1352.bin'));
  assert.ok(!fs.readFileSync('dist/includes/caches/manifest/1402.manifest', 'utf8').includes('phantomhen-bx-1352.bin'));
});

test('firmware changes reset an incompatible saved HEN and synchronize both selectors',()=>{
 const h=host('13.52');h.context.saveJbFlavor('hen','PhantomHEN1352');
 h.context.navigator.userAgent='Mozilla/5.0 (PlayStation 4/14.02) AppleWebKit/605.1.15';h.user.ps4Fw='14.02';
 h.context.updateHenFlavorVisibility('14.02');
 assert.equal(h.user.currentJbFlavor,'GoldHEN');assert.equal(h.local.jailbreakFlavor,'GoldHEN');assert.match(h.session.payload_path,/goldhen_/);
 for(const name of ['hen','hen2']){
  assert.equal(h.nodes['input[name="'+name+'"][value="PhantomHEN1352"]'].checked,false);
  assert.equal(h.nodes['input[name="'+name+'"][value="GoldHEN"]'].checked,true);
 }
});
test('damaged saved HEN preferences cannot resolve inherited registry properties',()=>{
 for(const value of ['constructor','toString','__proto__','missing-profile']){
  const h=host('13.52');h.user.currentJbFlavor=value;
  assert.doesNotThrow(()=>h.context.loadJbFlavor());assert.equal(h.user.currentJbFlavor,'GoldHEN');
  assert.match(h.session.payload_path,/goldhen_/);
 }
});
