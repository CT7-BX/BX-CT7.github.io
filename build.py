#!/usr/bin/env python3
"""Rebuild a pinned public upstream tree without modifying original upstream repository."""
import io, tarfile, urllib.request, shutil, subprocess, sys, hashlib, json
from pathlib import Path

SHA = '21c2d899c7381cc9f98e4dfb8da8504d2581b831'
URL = 'https://codeload.github.com/ArabPixel/WebKitty/tar.gz/' + SHA
root=Path(__file__).resolve().parent
dest=root/'dist'
if dest.exists():
    shutil.rmtree(dest)
dest.mkdir()
print('Baixando WebKitty fixado:', SHA)
with urllib.request.urlopen(urllib.request.Request(URL,headers={'User-Agent':'BX-CT7-rebuild/1.0'}),timeout=75) as resp:
    data=resp.read()
with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
    # Extract only regular files/directories, with path traversal protections.
    for member in archive.getmembers():
        parts=Path(member.name).parts[1:]
        if not parts: continue
        if member.issym() or member.islnk() or member.isdev(): continue
        path=Path(*parts)
        if path.is_absolute() or '..' in path.parts: raise ValueError('Invalid tar path')
        target=dest/path
        if member.isdir(): target.mkdir(parents=True,exist_ok=True)
        elif member.isfile():
            target.parent.mkdir(parents=True,exist_ok=True)
            with archive.extractfile(member) as src, target.open('wb') as out:
                shutil.copyfileobj(src,out)
from firmware_1402 import prepare_components, integrate_host
firmware_addon = prepare_components(dest)
from payload_updates import prepare, integrate
payload_addon = prepare(dest)
from authorized_hens import prepare as prepare_authorized_hens, integrate as integrate_authorized_hens
authorized_addon = prepare_authorized_hens(dest)
from hen_updates import prepare as prepare_hen_updates, integrate as integrate_hen_updates
hen_update_addon = prepare_hen_updates(dest)
# Freeze both original and separately pinned 14.02 components before presentation edits.
protected = {str(p.relative_to(dest)): hashlib.sha256(p.read_bytes()).hexdigest()
             for folder in ('src', 'includes/payloads') for p in (dest/folder).rglob('*') if p.is_file()}
subprocess.run([sys.executable,str(root/'patch_runtime.py'),str(dest)],check=True)
integrate_host(dest)
integrate(dest)
integrate_authorized_hens(dest)
integrate_hen_updates(dest)
for name, digest in protected.items():
    if not (dest/name).is_file() or hashlib.sha256((dest/name).read_bytes()).hexdigest() != digest:
        raise RuntimeError('Protected upstream file changed: ' + name)
(dest/'upstream-integrity.json').write_text(json.dumps({
    'repository': 'ArabPixel/WebKitty', 'revision': SHA,
    'protected_files': protected, 'physical_ps4_tested': False,
    'firmware_addons': [firmware_addon, payload_addon, authorized_addon, hen_update_addon]
}, indent=2) + '\n', encoding='utf-8')
# Metadata participates in the offline content revision too.
from presentation import stamp_manifests, apply_gta_theme
apply_gta_theme(dest, root / "overrides")
from host_runtime import assemble_host
assemble_host(dest, root / "overrides")
(dest/'.nojekyll').touch()
# Read-only firmware evidence: embed a validated matrix into the existing
# diagnostic report. This must not change the page layout or jailbreak logic.
from diagnostics.compatibility_matrix import publish as publish_compatibility_matrix
# Reconcile the published firmware/GH selectors with their read-only JS routing
# on every build; never infer support merely from an HTML option.
generated_matrix = dest / '.bx-compatibility-generated.json'
subprocess.run(['node', str(root / 'diagnostics/generate_compatibility_catalog.cjs'),
                str(dest), str(generated_matrix)], check=True)
publish_compatibility_matrix(dest, generated_matrix)
generated_matrix.unlink()
# Publish the standalone browser preview independently of PS4 payloads.
preview_dir = dest / 'bx-gta'
preview_dir.mkdir(parents=True, exist_ok=True)
shutil.copyfile(root / 'overrides/bx-gta/preview-v2.html', preview_dir / 'preview-v2.html')
shutil.copyfile(root / 'overrides/bx-gta/preview-v2.html', preview_dir / 'index.html')
stamp_manifests(dest)
print('Reconstrução disponível em:',dest)
