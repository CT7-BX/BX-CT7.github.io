"""Package author-authorized payloads using the host's existing selection path."""
import json
import re
import hashlib
from pathlib import Path

from firmware_1402 import download_selected
from runtime_patch import replace_required


COMPONENTS = [
    {
        'id': 'PhantomHENV3', 'label': 'PhantomHEN v3',
        'repository': 'idntusemodz/PhantomHEN',
        'revision': '7264ccfbcaf1f18142e7647950eae3088166f814',
        'source': 'phantomhen_1402.bin', 'filename': 'phantomhen-v3-1402.bin',
        'blob': 'a8b23f20262e6cd3cbf25d4aa4ddefe9710327aa',
        'firmwares': ['14.02'],
    },
    {
        'id': 'PhantomHENWebkit', 'label': 'PhantomHEN-Webkit',
        'repository': 'idntusemodz/PhantomHEN-Webkit',
        'revision': 'b5d67995462a93b66b1f665c985728d0ed7a0556',
        'source': 'phantomhen.bin', 'filename': 'phantomhen-webkit.bin',
        'blob': '1786b622de49ed2082e2276ba333a9caa33da4e6',
        'firmwares': ['14.00', '14.02'],
    },
]


def native_component():
    folder = Path(__file__).resolve().parent / 'native-phantomhen/artifacts'
    payload = folder / 'phantomhen-1352.bin'
    manifest = folder / 'manifest.json'
    if not payload.is_file() or not manifest.is_file():
        raise RuntimeError('Compile native-phantomhen/build.sh before packaging PhantomHEN 13.52')
    data = payload.read_bytes()
    metadata = json.loads(manifest.read_text(encoding='utf-8'))
    if (metadata.get('filename') != payload.name or
            metadata.get('firmwares') != ['13.52'] or
            metadata.get('size') != len(data) or len(data) < 4096 or data[0] != 0xe9 or
            metadata.get('sha256') != hashlib.sha256(data).hexdigest()):
        raise ValueError('PhantomHEN 13.52 binary does not match its compiled manifest')
    return {
        'id': 'PhantomHEN1352', 'label': 'PhantomHEN 13.52 (BX build)',
        'repository': 'CT7-BX/BX-CT7.github.io',
        'source': 'native-phantomhen/artifacts/phantomhen-1352.bin',
        'filename': 'phantomhen-bx-1352.bin', 'firmwares': ['13.52'],
        'sha256': metadata['sha256'], 'size': len(data),
        'physical_ps4_tested': False,
    }


def prepare(root):
    native = native_component()
    components = COMPONENTS + [native]
    for component in COMPONENTS:
        download_selected(root, component['repository'], component['revision'], {
            component['source']: (
                'includes/payloads/HEN/' + component['filename'], component['blob'])
        })
    target = root / 'includes/payloads/HEN' / native['filename']
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes((Path(__file__).resolve().parent / native['source']).read_bytes())
    metadata = {
        'components': components,
        'verification': 'pinned_files_and_selection_only',
        'physical_ps4_tested': False,
        'authorization': 'Original-file author authorized inclusion in the BX-HEN project chat on 2026-11-29. This does not relicense third-party works.',
        'deadhen': 'Pending: inspected source archive has no compiled payload and its README declares only 5.05-12.02.',
    }
    (root / 'authorized-hens.json').write_text(
        json.dumps(metadata, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    return metadata


def integrate(root):
    components = json.loads((root / 'authorized-hens.json').read_text(encoding='utf-8'))['components']
    registry = {c['id']: {'filename': c['filename'], 'firmwares': c['firmwares']}
                for c in components}
    path = root / 'includes/js/HENs.js'
    source = path.read_text(encoding='utf-8')
    source = '''var BX_AUTHORIZED_HENS = %s;

function bxAuthorizedHenSupported(value) {
    var component = bxAuthorizedHen(value);
    return !!component && component.firmwares.indexOf(getPs4FwVersion()) !== -1;
}

function bxAuthorizedHen(value) {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(BX_AUTHORIZED_HENS, value)
        ? BX_AUTHORIZED_HENS[value] : null;
}

function bxHenSupported(value) {
    var fw = getPs4FwVersion();
    if (!fw || !isFirmwareSupported(fw)) return false;
    if (bxAuthorizedHen(value)) return bxAuthorizedHenSupported(value);
    var number = parseFloat(fw);
    if (value === 'GoldHEN') return number >= 5.05 && number <= 14.02;
    if (value === 'PS4HEN') return fw === '4.55' || fw === '4.74' || (number >= 5.00 && number <= 14.02);
    if (value === 'nexHEN') return number >= 5.05 && number <= 14.00;
    return false;
}

function bxNormalizeHenSelection() {
    var current = user.currentJbFlavor;
    if (bxHenSupported(current)) return;
    var fallback = bxHenSupported('GoldHEN') ? 'GoldHEN' : (bxHenSupported('PS4HEN') ? 'PS4HEN' : DEFAULT_HEN);
    user.currentJbFlavor = fallback;
    storage.set('jailbreakFlavor', fallback);
    if (bxHenSupported(fallback)) {
        if (fallback === 'PS4HEN') PS4HEN();
        else GoldHEN();
    } else if (storage.session.getString && storage.session.remove) {
        var selected = storage.session.getString('payload_path', null);
        if (selected && selected.indexOf(HEN_BASE_PATH) === 0) storage.session.remove('payload_path');
    }
    var names = ['hen', 'hen2'];
    for (var i = 0; i < names.length; i++) {
        if (bxAuthorizedHen(current) || current === 'GoldHEN' || current === 'PS4HEN' || current === 'nexHEN') {
            var previous = document.querySelector('input[name="' + names[i] + '"][value="' + current + '"]');
            if (previous) previous.checked = false;
        }
        var selectedInput = document.querySelector('input[name="' + names[i] + '"][value="' + fallback + '"]');
        if (selectedInput) selectedInput.checked = true;
    }
}

function bxUpdateAuthorizedHenChoices() {
    bxNormalizeHenSelection();
    var ids = ['GoldHEN', 'PS4HEN', 'nexHEN'];
    for (var id in BX_AUTHORIZED_HENS) {
        if (Object.prototype.hasOwnProperty.call(BX_AUTHORIZED_HENS, id)) ids.push(id);
    }
    for (var n = 0; n < ids.length; n++) {
        var value = ids[n];
        var supported = bxHenSupported(value);
        var names = ['hen', 'hen2'];
        for (var i = 0; i < names.length; i++) {
            var input = document.querySelector('input[name="' + names[i] + '"][value="' + value + '"]');
            if (input) input.disabled = !supported;
        }
        if (bxAuthorizedHen(value)) {
            toggleVisibility(value + '-label-initial', true);
            toggleVisibility(value + '-label-exploit', true);
        }
    }
}

''' % json.dumps(registry) + source
    path.write_text(source, encoding='utf-8')
    replace_required(root, 'includes/js/HENs.js', 'function chooseHEN() {', '''function chooseHEN() {
    bxNormalizeHenSelection();
    if (!bxHenSupported(user.currentJbFlavor)) {
        user.blockJailbreak = false;
        alert('Este componente não declara suporte ao firmware atual.');
        return false;
    }
    var component = bxAuthorizedHen(user.currentJbFlavor);
    if (component) {
        storage.session.set('payload_path', HEN_BASE_PATH + component.filename);
        return;
    }''')
    replace_required(root, 'includes/js/HENs.js', 'function saveJbFlavor(name, value) {', '''function saveJbFlavor(name, value) {
    if (!bxHenSupported(value)) {
        alert('Este componente não declara suporte ao firmware atual.');
        loadJbFlavor();
        return;
    }''')
    replace_required(root, 'includes/js/HENs.js', 'function loadJbFlavor() {', '''function loadJbFlavor() {
    bxUpdateAuthorizedHenChoices();''')
    replace_required(root, 'includes/js/HENs.js',
                     'function updateHenFlavorVisibility(fwVersion) {', '''function updateHenFlavorVisibility(fwVersion) {
    bxUpdateAuthorizedHenChoices();''')
    page = root / 'index.html'
    html = page.read_text(encoding='utf-8')
    # Copy the existing selector markup so both menus retain their styling.
    for suffix in ('initial', 'exploit'):
        pattern = r'<label\b[^>]*id="nexHEN-label-' + suffix + r'"[^>]*>[\s\S]*?</label>'
        matches = list(re.finditer(pattern, html))
        if len(matches) != 1:
            raise ValueError('HEN selector markup changed: ' + suffix)
        match = matches[0]
        labels = []
        for component in components:
            label = match.group().replace('nexHEN', component['id'])
            label = re.sub(r'title="[^"]*"', '', label)
            label = re.sub(r'(<span\b[^>]*>)[\s\S]*?(</span>)',
                           lambda m: m[1] + component['label'] + '<br>' + ' / '.join(component['firmwares']) + ' · experimental' + m[2], label)
            label = label.replace('class="hidden ', 'class="', 1)
            label = label.replace('<input ', '<input disabled ', 1)
            label = label.replace('<label', '<label title="Seleção disponível somente no firmware declarado. Sem validação física no PS4."', 1)
            labels.append(label)
        html = html[:match.end()] + '\n' + '\n'.join(labels) + html[match.end():]
    page.write_text(html, encoding='utf-8')
    for firmware, manifest_name in [('13.52', '1302-1352.manifest'),
                                    ('14.00', '1400.manifest'), ('14.02', '1402.manifest')]:
        manifest = root / 'includes/caches/manifest' / manifest_name
        text = manifest.read_text(encoding='utf-8')
        entries = ['../../../authorized-hens.json'] + [
            '../../../includes/payloads/HEN/' + c['filename']
            for c in components if firmware in c['firmwares']]
        manifest.write_text(text.replace('CACHE:', 'CACHE:\n' + '\n'.join(entries), 1), encoding='utf-8')
