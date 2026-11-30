#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${PS4SDK:?Set PS4SDK to the pinned ps4-payload-sdk checkout}"
for command in gcc objcopy make python3; do command -v "$command" >/dev/null; done
python3 verify_source.py
make -C "$PS4SDK/libPS4"
make -C kpayload
python3 - <<'PY'
from pathlib import Path

def embed(source, output, symbol):
    data=source.read_bytes()
    if not data: raise ValueError('Empty asset: '+str(source))
    rows=[','.join('0x%02x'%v for v in data[i:i+16]) for i in range(0,len(data),16)]
    output.write_text('static const unsigned char '+symbol+'[] = {\n'+',\n'.join(rows)+'\n};\nstatic const unsigned int '+symbol+'_len = '+str(len(data))+';\n')
for name in ('plugin_bootloader','plugin_loader','plugin_server','plugin_mono','plugin_shellcore'):
    embed(Path('installer/assets/prx')/(name+'.prx'),Path('installer/source')/(name+'.prx.inc.c'),name+'_prx')
embed(Path('hen.ini'),Path('installer/source/hen.ini.inc.c'),'hen_ini')
PY
make -C installer
mkdir -p artifacts
cp installer/installer.bin artifacts/phantomhen-1352.bin
python3 - <<'PY'
import hashlib,json
from pathlib import Path
p=Path('artifacts/phantomhen-1352.bin');b=p.read_bytes()
if len(b)<4096 or b[0]!=0xe9:raise ValueError('Invalid raw payload entry/size')
metadata={'filename':p.name,'firmwares':['13.52'],'size':len(b),'sha256':hashlib.sha256(b).hexdigest(),'physical_ps4_tested':False,'sdk_revision':'fd4f7299d1da5f5601c164a02b6d6d019ac8630a','source_archive_sha256':Path('SOURCE-SHA256.txt').read_text().split()[0]}
Path('artifacts/manifest.json').write_text(json.dumps(metadata,indent=2)+'\n')
print('Built',p,len(b),metadata['sha256'])
PY
