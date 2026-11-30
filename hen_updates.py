"""Pinned HEN payload cohort and shared selection corrections; kernel chains stay intact."""
import hashlib
import json
import re
import shutil
from pathlib import Path

from firmware_1402 import download_selected
from runtime_patch import replace_required

REVISION = 'bb5b65b8b7935f91a61516f06dbddb9f07674cd6'
UPDATES = {
    'includes/payloads/HEN/PS4HEN.bin': (
        '637d9bdab4841f3d3cc7fe4bec1be839484fb61e',
        'dbf4956bd7a9593b99a8ee0dd69b8f53145006d8'),
    'includes/payloads/HEN/nexHEN-ps4.elf': (
        'e9675ca11fb9307bdbe3ddee563b9033592341ed',
        '8d1521e56546e65e88130f83b17b9220903e5b30'),
    'includes/payloads/HEN/goldhen_v2.4b18.13.bin': (
        '682bea0de0be660d0522e018d3d250e7d1b7ee83',
        '01f35104b8aee0fa9c5f1758ea32c784a869c1ff'),
    'includes/payloads/Bins/elfldr.bin': (
        'c77db352883593d3032cf3b29b2775c6e641e99a',
        '73aef583e06a5ae4b9ed6eaabb6da2c3e2be334a'),
    'includes/payloads/Bins/elfldr.elf': (
        'd67e13a7f976f19c0249586431745df8ab371c28',
        '16519ed2124a41ac4198129276985df301ab24ed'),
}


def gitblob(raw):
    return hashlib.sha1(('blob %d\0' % len(raw)).encode() + raw).hexdigest()


def prepare(root):
    root = Path(root)
    stage = root / '.bx-hen-refresh'
    if stage.exists():
        raise ValueError('Unexpected HEN staging directory')
    stage.mkdir()
    try:
        download_selected(stage, 'ArabPixel/WebKitty', REVISION,
                          {path: (path, new) for path, (old, new) in UPDATES.items()})
        files = {}
        # Validate the complete cohort before replacing any canonical file.
        for path, (previous, expected) in UPDATES.items():
            before = root / path
            raw = (stage / path).read_bytes()
            if not before.is_file() or gitblob(before.read_bytes()) != previous:
                raise ValueError('Unexpected previous HEN component: ' + path)
            if gitblob(raw) != expected or len(raw) < 64:
                raise ValueError('Invalid refreshed HEN component: ' + path)
            if path.endswith('.elf') and raw[:6] != b'\x7fELF\x02\x01':
                raise ValueError('Expected little-endian ELF64: ' + path)
            if '/HEN/' in path and path.endswith('.bin') and raw[0] != 0xe9:
                raise ValueError('Invalid raw HEN entry: ' + path)
            files[path] = {
                'previous_blob': previous, 'blob': expected,
                'size': len(raw), 'sha256': hashlib.sha256(raw).hexdigest(),
            }
        for path in UPDATES:
            shutil.copyfile(stage / path, root / path)
    finally:
        shutil.rmtree(stage)
    metadata = {
        'repository': 'ArabPixel/WebKitty', 'revision': REVISION,
        'physical_ps4_tested': False, 'files': files,
        'goldhen_default': 'GHv2.4b18.14',
        'phantomhen': 'Existing pinned author builds and BX 13.52 build retained.',
        'scope': 'HEN payload cohort and browser selection; existing kernel chains retained.',
    }
    (root / 'hen-updates.json').write_text(
        json.dumps(metadata, indent=2) + '\n', encoding='utf-8')
    return metadata


def integrate(root):
    root = Path(root)
    path = root / 'includes/js/HENs.js'
    source = path.read_text(encoding='utf-8')
    start = source.find('function setGoldHENVer(value) {')
    end = source.find('function saveJbFlavor(name, value) {', start)
    if start < 0 or end < 0:
        raise ValueError('GoldHEN preference boundaries changed')
    policy = (Path(__file__).resolve().parent / 'overrides/hen-version-policy.js').read_text(encoding='utf-8')
    path.write_text(source[:start] + policy.rstrip() + '\n\n' + source[end:], encoding='utf-8')
    replace_required(root, 'includes/js/HENs.js', 'function GoldHEN() {',
                     "function GoldHEN() {\n    if (!bxHenSupported('GoldHEN')) return false;")
    replace_required(root, 'includes/js/HENs.js',
                     "    var version = storage.getString('GHVer', GOLDHEN_DEFAULT);",
                     """    var version = storage.getString('GHVer', GOLDHEN_DEFAULT);
    if (!isGoldHENVersionAllowed(version)) {
        version = GOLDHEN_DEFAULT;
        storage.set('GHVer', version);
    }""")
    for old, new in [
        ("var hideGoldHEN = (fwNum > 14.02 || fwNum < 5.05) ? true : false;",
         "var hideGoldHEN = !bxHenSupported('GoldHEN');"),
        ("var hidenexHEN = !isFirmwareSupported(fwNum) || fwNum === 14.02;",
         "var hidenexHEN = !bxHenSupported('nexHEN');"),
        ("var hidePS4HEN = (fwNum > commonMax && fwNum !== 14.02 && fwNum != 4.55 && fwNum != 4.74) ? true : false;",
         "var hidePS4HEN = !bxHenSupported('PS4HEN');"),
    ]:
        replace_required(root, 'includes/js/HENs.js', old, new)
    for name, expected in [('events.js', 2), ('jailbreak.js', 1), ('jailbreak-legacy.js', 1)]:
        script = root / 'includes/js' / name
        text = script.read_text(encoding='utf-8')
        text, count = re.subn(r'(?m)^(\s*)chooseHEN\(\);', r'\1if (chooseHEN() === false) return;', text)
        if count != expected:
            raise ValueError('HEN launch caller changed: ' + name)
        script.write_text(text, encoding='utf-8')
    for manifest in (root / 'includes/caches/manifest').glob('*.manifest'):
        text = manifest.read_text(encoding='utf-8')
        manifest.write_text(text.replace('CACHE:', 'CACHE:\n../../../hen-updates.json', 1), encoding='utf-8')
