"""Check the uploaded native source before compilation; never execute PS4 code."""
from pathlib import Path
import configparser
import re
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parent
version = (root / 'installer/include/version.h').read_text()
assert '#define MIN_FW 1352' in version and '#define MAX_FW 1352' in version
dispatch = (root / 'kpayload/source/offsets_file.c').read_text()
assert re.search(r'case 1352:\s*return &offsets_1352;', dispatch)
assert (root / 'kpayload/source/offsets/1352.c').is_file()
accepted = set(re.findall(r'MATCH\("([^\"]+)"\)', (root / 'installer/source/config.c').read_text()))
ini = configparser.ConfigParser()
ini.read(root / 'hen.ini')
assert set(ini['HEN']) <= accepted, 'INI contains unimplemented settings'
assert ini['HEN']['config_version'] == '3'
assert ini['HEN']['target_id'] == '0'
for name in ('bootloader', 'loader', 'server', 'mono', 'shellcore'):
    p = root / ('installer/assets/prx/plugin_' + name + '.prx')
    assert p.is_file() and p.stat().st_size > 0, 'Missing bundled plugin: ' + name
for p in (root / 'installer/assets/settings').rglob('*.xml'):
    ET.parse(p)
print('Source checks passed: exact firmware 13.52, dispatch, INI, plugins and XML')
