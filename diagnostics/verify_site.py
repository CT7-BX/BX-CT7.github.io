#!/usr/bin/env python3
"""Verify BX-HEN UI assets and PKG Store before publishing.

Local syntax/integrity checks are not proof of PS4 compatibility.
"""
import ast
import hashlib
import json
import pathlib
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser
from urllib.parse import urlsplit
from urllib.parse import unquote

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "dist"
CHECK_FILES = [
    "patch_runtime.py",
    "overrides/minimal.css",
    "dist/index.html",
    "dist/includes/css/minimal.css",
    "overrides/bx-hen-site/index.html",
    "overrides/bx-hen-site/extras.js",
    "overrides/bx-hen-site/core.js",
    "overrides/bx-hen-site/lifecycle.js",
    "dist/bx-hen/lifecycle.js",
    "dist/bx-hen/core.js",
    "dist/bx-hen/lifecycle.js",
    "overrides/bx-hen-site/test-monitor.js",
    "overrides/bx-hen-site/compatibility.js",
    "overrides/bx-hen-site/store/index.html",
    "overrides/bx-hen-site/store/catalog.json",
    "overrides/bx-hen-site/extras.css",
    "overrides/bx-hen-site/test-monitor.css",
    "overrides/bx-hen-site/compatibility.css",
    "overrides/bx-theme-bridge.css",
    "dist/bx-hen/index.html",
    "dist/bx-hen/store/index.html",
    "dist/bx-hen/store/catalog.json",
]
JS_ASSETS = [
    "dist/includes/js/settings-accessibility.js",
    "dist/includes/js/language.js",
    "dist/includes/js/cache-status.js",
    "dist/includes/js/iframe_cache.js",
    "dist/includes/js/languages/pt-br.js",
    "dist/includes/js/site-status.js",
    "dist/includes/js/dev-diagnostics.js",
    "dist/bx-hen/extras.js",
    "dist/bx-hen/core.js",
    "dist/bx-hen/test-monitor.js",
    "dist/bx-hen/compatibility.js",
]


def check(condition, message):
    if not condition:
        raise ValueError(message)


class PageInspector(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.refs = []
        self.scripts = []
        self.in_script = False
        self.script_buffer = []
        self.script_type = ""
        self.json_scripts = []
        self.module_scripts = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if attrs.get("id"):
            check(attrs["id"] not in self.ids, "HTML duplicate id: " + attrs["id"])
            self.ids.add(attrs["id"])
        for attr in ("src", "href"):
            if attrs.get(attr):
                self.refs.append(attrs[attr])
        if tag == "script" and not attrs.get("src"):
            self.in_script = True
            self.script_buffer = []
            self.script_type = attrs.get("type", "").strip().lower()

    def handle_data(self, data):
        if self.in_script:
            self.script_buffer.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self.in_script:
            source = "".join(self.script_buffer)
            if self.script_type == 'application/json' or self.script_type.endswith('+json'):
                self.json_scripts.append(source)
            elif self.script_type in ('', 'module', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript'):
                if self.script_type == 'module':
                    self.module_scripts.add(len(self.scripts))
                self.scripts.append(source)
            self.in_script = False


def check_html(rel, allow_http=False):
    path = SITE / rel
    parsed = PageInspector()
    parsed.feed(path.read_text(encoding="utf-8"))
    for ref in parsed.refs:
        if ref == 'about:blank' or ref.startswith(("#", "mailto:", "data:")):
            continue
        url = urlsplit(ref)
        if url.scheme or url.netloc:
            check(url.scheme == "https" or (allow_http and url.scheme == "http"),
                  "Non-HTTPS external link in " + rel + ": " + ref)
            continue
        dest = (path.parent / unquote(url.path)).resolve()
        check(dest == SITE.resolve() or SITE.resolve() in dest.parents, "Reference escapes site: " + ref)
        check(dest.is_file() or (dest.is_dir() and (dest / "index.html").is_file()),
              "Missing local reference " + ref + " in " + rel)
    for data in parsed.json_scripts:
        json.loads(data)
    for position, script in enumerate(parsed.scripts):
        if script.strip():
            with tempfile.NamedTemporaryFile(mode="w", suffix=".mjs" if position in parsed.module_scripts else ".js", encoding="utf-8") as tmp:
                tmp.write(script)
                tmp.flush()
                subprocess.run(["node", "--check", tmp.name], check=True, capture_output=True, text=True)


def check_cache():
    manifests = list((SITE / 'includes/caches/manifest').glob('*.manifest'))
    check(bool(manifests), 'Missing cache manifests')
    for manifest in manifests:
        section = 'CACHE:'
        text = manifest.read_text(encoding='utf-8')
        check(text.startswith('CACHE MANIFEST\n'), 'Invalid manifest header')
        check(bool(re.search(r'^# BX-CT7 content: [a-f0-9]{64}$', text, re.M)),
              'Missing content revision: ' + manifest.name)
        cache_entries = text.split('CACHE:', 1)[-1].split('NETWORK:', 1)[0].split('FALLBACK:', 1)[0].splitlines()
        for asset in ('includes/payloads/HEN/nexHEN-ps4.elf', 'includes/payloads/Bins/elfldr.bin',
                      'includes/payloads/Bins/elfldr.elf'):
            check('../../../' + asset in cache_entries, 'Missing nexHEN offline dependency: ' + asset)
        for line in text.splitlines()[1:]:
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            if line in ('CACHE:', 'NETWORK:', 'FALLBACK:'):
                section = line
                continue
            if section != 'CACHE:':
                continue
            url = urlsplit(line)
            check(not url.scheme and not url.netloc, 'External cache entry: ' + line)
            target = (manifest.parent / unquote(url.path)).resolve()
            check(target == SITE.resolve() or SITE.resolve() in target.parents, 'Cache entry escapes site')
            check(target.is_file() or (target / 'index.html').is_file(),
                  'Missing cache resource in ' + manifest.name + ': ' + line)


def check_catalog():
    data = json.loads((SITE / "bx-hen/store/catalog.json").read_text(encoding="utf-8"))
    check(data.get("schema_version") == 1, "Wrong catalog schema")
    check(isinstance(data.get("items"), list), "Missing catalog items")
    ids = set()
    for item in data["items"]:
        check(isinstance(item, dict), "Bad item")
        name = item.get("id")
        check(isinstance(name, str) and bool(re.fullmatch(r"[a-z0-9-]{2,70}", name)), "Bad item ID")
        check(name not in ids, "Duplicate item ID " + name)
        ids.add(name)
        for field in ("title", "version", "category", "description", "license"):
            check(isinstance(item.get(field), str) and bool(item[field].strip()), "Missing item field " + field)
        check(item.get("status") in ("available", "planned"), "Invalid item status")
        if item["status"] == "available":
            url = item.get("download_url")
            check(isinstance(url, str) and url.startswith("https://"), "Available file lacks HTTPS link")
            urlparts = urlsplit(url)
            check(urlparts.scheme == "https" and bool(urlparts.hostname) and not urlparts.username,
                  "Invalid PKG URL")
            check(re.fullmatch(r"[a-fA-F0-9]{64}", item.get("sha256") or ""), "Available file missing SHA-256")
            check(item["license"] != "A confirmar", "Available file without verified distribution permission")
        else:
            check(item.get("download_url") is None, "Planned files must not show download URLs")



def check_minimal_host():
    """Guard the single-page presentation and offline cache against regressions."""
    html = (SITE / "index.html").read_text(encoding="utf-8")
    css = (SITE / "includes/css/minimal.css").read_text(encoding="utf-8")
    legacy_html = (SITE / "bx-hen/index.html").read_text(encoding="utf-8")
    expected_minimal = './includes/css/minimal.css?v=' + hashlib.sha256(css.encode('utf-8')).hexdigest()[:16]
    minimal_refs = [ref for ref in re.findall(r'href="([^"]*)"', html)
                    if urlsplit(ref).path == './includes/css/minimal.css']
    check(minimal_refs == [expected_minimal],
          "Minimal stylesheet missing or duplicated in main host")
    check("bx-minimal-v1" in html and "localStorage.setItem('theme','index')" in html,
          "Minimal theme migration not injected before page startup")
    check('window.location.replace("../")' in legacy_html,
          "Legacy dashboard does not redirect to the single main page")
    release = json.loads((SITE / 'release.json').read_text(encoding='utf-8'))
    check(release.get('schema_version') == 1 and
          bool(re.fullmatch(r'[a-f0-9]{40}|local-build', release.get('revision', ''))),
          'Invalid public release metadata')
    check('data-revision="' + release['revision'] + '"' in html,
          'Loaded-page revision does not match release metadata')
    check(len(re.findall(r'src="\./includes/js/site-status\.js\?bxv=[a-f0-9]{16}"', html)) == 1,
          'Release status script missing or duplicated')
    check("width:max-content" not in css, "Unsupported legacy width remains in minimal CSS")
    hen_options = re.search(r"#choosejb-initial\s*>\s*div\s*\{([^}]*)\}", css)
    check(hen_options is not None and bool(re.search(
          r"(?:flex-direction\s*:\s*row|flex-flow\s*:\s*row\s+wrap)\s*!important",
          hen_options.group(1))),
          "HEN option layout may inherit a conflicting mobile flex direction")
    manifests = list((SITE / "includes/caches/manifest").glob("*.manifest"))
    check(bool(manifests), "No offline cache manifests generated")
    for manifest in manifests:
        check("../../../includes/css/minimal.css" in manifest.read_text(encoding="utf-8"),
              "Minimal CSS missing in cache manifest: " + manifest.name)
        check('../../../includes/js/site-status.js?bxv=' in manifest.read_text(encoding='utf-8'),
              'Release status script missing from offline cache')
        for asset in ('bx-hen/store/index.html', 'bx-hen/store/catalog.json'):
            check('../../../' + asset in manifest.read_text(encoding='utf-8').split('CACHE:',1)[1].split('NETWORK:',1)[0].splitlines(),
                  'Local catalog missing from offline cache: ' + asset)
        check('../../../includes/js/languages/pt-br.js' in manifest.read_text(encoding='utf-8'),
              'Portuguese translation missing from offline cache')


def check_upstream_integrity():
    inventory = json.loads((SITE/'upstream-integrity.json').read_text(encoding='utf-8'))
    expected = re.search(r"^SHA = '([a-f0-9]{40})'$", (ROOT/'build.py').read_text(encoding='utf-8'), re.M)
    check(expected is not None and inventory.get('revision') == expected.group(1), 'Upstream revision mismatch')
    check(inventory.get('physical_ps4_tested') is False, 'Unverified physical test claim')
    files = inventory.get('protected_files')
    actual = {p.relative_to(SITE).as_posix() for folder in ('src','includes/payloads')
              for p in (SITE/folder).rglob('*') if p.is_file()}
    check(isinstance(files, dict) and set(files) == actual and bool(actual), 'Incomplete protected file inventory')
    for name, expected_hash in files.items():
        check(hashlib.sha256((SITE/name).read_bytes()).hexdigest() == expected_hash,
              'Protected file checksum mismatch: ' + name)




# These are Git blob identities of the five unchanged PRX files from the uploaded archive.
NATIVE_PLUGIN_BLOBS = {
    'plugin_bootloader.prx': '5b00321303ed9c1e4b5a05fde1ec58b023dccbbb',
    'plugin_loader.prx': 'b2538ca39509b2be2565a58b54282c5db4963d62',
    'plugin_mono.prx': '8fb87a2e5ec2fbfaca130aa7271966104ffccd53',
    'plugin_server.prx': '9241ddff18913161ebff1ca6033667ab032b474a',
    'plugin_shellcore.prx': 'b3a79f642d38a4e0e46c3045caec34cbec62c1b8',
}


def check_native_binary(rel, path):
    """Inspect registered binaries as bytes; all other tracked files remain UTF-8 checked."""
    name = rel.as_posix()
    if name.startswith('native-phantomhen/installer/assets/prx/') and path.name in NATIVE_PLUGIN_BLOBS:
        check(name == 'native-phantomhen/installer/assets/prx/' + path.name,
              'Unexpected native plugin path')
        raw = path.read_bytes()
        blob = hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest()
        check(blob == NATIVE_PLUGIN_BLOBS[path.name], 'Native plugin checksum mismatch: ' + name)
        return True
    if name == 'native-phantomhen/artifacts/phantomhen-1352.bin':
        raw = path.read_bytes()
        metadata = json.loads((path.parent / 'manifest.json').read_text(encoding='utf-8'))
        check(metadata.get('filename') == path.name and metadata.get('firmwares') == ['13.52'],
              'Invalid native payload firmware manifest')
        check(len(raw) >= 4096 and raw[0] == 0xe9 and metadata.get('size') == len(raw),
              'Invalid native payload entry or length')
        check(metadata.get('sha256') == hashlib.sha256(raw).hexdigest(),
              'Native payload checksum mismatch')
        return True
    return False


def check_repository_sources():
    """Check every tracked text source without running application or payload code."""
    result = subprocess.run(['git', 'ls-files', '-z'], cwd=ROOT, check=True, capture_output=True)
    files = [pathlib.Path(name.decode('utf-8')) for name in result.stdout.split(b'\0') if name]
    # Include newly added sources before the first commit too.
    extra = subprocess.run(['git', 'ls-files', '--others', '--exclude-standard', '-z'], cwd=ROOT, check=True, capture_output=True)
    files += [pathlib.Path(name.decode('utf-8')) for name in extra.stdout.split(b'\0') if name]
    count = 0
    for rel in sorted(set(files)):
        path = ROOT / rel
        if not path.is_file():
            continue
        if check_native_binary(rel, path):
            continue
        source = path.read_text(encoding='utf-8')
        if path.suffix == '.py':
            ast.parse(source, filename=str(rel))
        elif path.suffix in ('.js', '.cjs', '.mjs'):
            subprocess.run(['node', '--check', str(path)], check=True, capture_output=True, text=True)
        elif path.suffix == '.json':
            json.loads(source)
        elif path.suffix == '.html':
            parsed = PageInspector()
            parsed.feed(source)
            for data in parsed.json_scripts:
                json.loads(data)
            for position, script in enumerate(parsed.scripts):
                if script.strip():
                    with tempfile.NamedTemporaryFile(mode='w', suffix='.mjs' if position in parsed.module_scripts else '.js', encoding='utf-8') as tmp:
                        tmp.write(script); tmp.flush()
                        subprocess.run(['node', '--check', tmp.name], check=True, capture_output=True, text=True)
        count += 1
    print('Repository text sources inspected:', count)



def check_host_runtime():
    """Reject mixed host generations; this never executes a chain or payload."""
    metadata = json.loads((SITE / 'host-runtime.json').read_text())
    release = json.loads((SITE / 'release.json').read_text())
    revision = release['revision']
    check(metadata.get('schema_version') == 2 and metadata.get('cache_protocol') == 2, 'Unexpected host/cache protocol')
    check(metadata.get('revision') == revision, 'Mixed host release metadata')
    check(metadata.get('physical_ps4_tested') is False, 'Automated build must not claim physical validation')
    for name, reference in metadata['host_assets'].items():
        check(re.fullmatch(r'includes/js/[A-Za-z0-9_-]+\.js', name), 'Invalid host asset path')
        digest = hashlib.sha256((SITE / name).read_bytes()).hexdigest()[:16]
        check(reference == name + '?bxv=' + digest, 'Incorrect host resource identity: ' + name)
    for name in ('index.html', 'exploit.html'):
        check('data-bx-host-revision="' + revision + '"' in (SITE/name).read_text(), 'Mixed main/minimal release')
    for page in [SITE/'cache.html'] + list((SITE/'includes/caches').glob('cache*.html')):
        check('data-bx-cache-revision="' + revision + '"' in page.read_text(), 'Mixed cache page: ' + str(page))
    for manifest in (SITE/'includes/caches/manifest').glob('*.manifest'):
        entries = manifest.read_text().splitlines()
        for name, reference in metadata['host_assets'].items():
            check('../../../' + name not in entries, 'Unversioned critical host dependency: ' + name)
            check('../../../' + reference in entries, 'Missing critical offline dependency: ' + name)
        for name in ('host-intent.js','host-return.js'):
            check('../../../' + metadata['host_assets']['includes/js/' + name] in entries, 'Missing host coordinator: ' + str(manifest))
        check('../../../host-runtime.json' in entries, 'Missing host metadata')


def main():
    check_repository_sources()
    for rel in CHECK_FILES + JS_ASSETS:
        path = ROOT / rel
        check(path.is_file(), "Missing " + rel)
        raw = path.read_bytes()
        check(b"\r" not in raw, "Unexpected CR/CRLF line breaks: " + rel)
        raw.decode("utf-8")
        check(raw.endswith(b"\n"), "Missing final newline: " + rel)
    check_minimal_host()
    check_cache()
    check_host_runtime()
    # The original host intentionally supports HTTP payload-server navigation.
    check_html('index.html', allow_http=True)
    check_html('cache.html')
    check_html('exploit.html', allow_http=True)
    check_html("bx-hen/index.html")
    check_html("bx-hen/store/index.html")
    check_html("bx-gta/index.html")
    check_html("bx-gta/preview-v2.html")
    generated_scripts = {ROOT / rel for rel in JS_ASSETS}
    generated_scripts.update((SITE / "includes/js").rglob("*.js"))
    for script_path in sorted(generated_scripts):
        subprocess.run(["node", "--check", str(script_path)], check=True, capture_output=True, text=True)
    check_catalog()
    check_upstream_integrity()
    print("BX-HEN verification: syntax, UTF-8, LF line breaks, references and catalog OK")
    print("Note: no PS4 or kernel capability is tested here.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        print("BX-HEN verification failed:", exc, file=sys.stderr)
        if isinstance(exc, subprocess.CalledProcessError) and exc.stderr:
            print(exc.stderr[-2000:], file=sys.stderr)
        sys.exit(1)
