"""Overlay the BX adapter onto an exact Apollo checkout before building."""
from pathlib import Path
import shutil,sys
root=Path(__file__).resolve().parents[1]
apollo=Path(sys.argv[1]).resolve()
core=(root/'web/core.js').read_text()
page=(root/'web/index.html').read_text().replace('/* CORE_PLACEHOLDER */',core).replace('/* CLIENT_PLACEHOLDER */',(root/'web/client.js').read_text()).replace('/* UI_PLACEHOLDER */',(root/'web/ui.js').read_text()).encode()
header='/* Generated web UI. SPDX-License-Identifier: GPL-3.0-or-later */\nstatic const unsigned char bx_world_page[] = {\n'
header+='\n'.join(','.join(str(x) for x in page[p:p+32])+',' for p in range(0,len(page),32))
header+='\n};\nstatic const unsigned long bx_world_page_len = sizeof(bx_world_page);\n'
(apollo/'include/bx_world_page.h').write_text(header)
for item in (root/'native').iterdir():
    if item.suffix in ('.c','.h') and item.stem != 'bx_transfer':shutil.copy(item,apollo/('source' if item.suffix=='.c' else 'include')/item.name)
# Upstream saves.h has no include guard; BX is included by both main and adapter.
p=apollo/'include/saves.h'
p.write_text('#pragma once\n'+p.read_text())
# Current dbglogger exposes POST body readers and renamed its original API.
names={'dWebRequest_t':'web_request_t','dWebResponse_t':'web_response_t','dWebReqHandler_t':'web_handler_t','dbg_webserver_start':'web_server_start','dbg_webserver_stop':'web_server_stop','dbg_simpleWebServerHandler':'web_simple_handler'}
for p in (apollo/'source').glob('*.c'):
    s=p.read_text()
    if any(name in s for name in names):
        for a,b in names.items():s=s.replace(a,b)
        s='#include <dbglogger_web.h>\n'+s
        p.write_text(s)
p=apollo/'source/main.c';s=p.read_text()
anchor='\twhile (!close_app)\n\t{\n#ifdef APOLLO_ENABLE_LOGGING'
assert s.count(anchor)==1,'Apollo main loop changed; review the integration.'
start='''\t/* BX opens its local receiver after all Apollo services are initialized. */
\t{
\t\tchar bx_db_path[256];
\t\tsnprintf(bx_db_path, sizeof(bx_db_path), SAVES_DB_PATH, apollo_config.user_id);
\t\tlist_t* bx_saves = ReadUserList(bx_db_path);
\t\tbx_world_open(bx_saves);
\t\tif (bx_saves) UnloadGameList(bx_saves);
\t\tclose_app = 1;
\t}
'''
s=s.replace('#include "saves.h"','#include "saves.h"\n#include "bx_world.h"',1).replace(anchor,start+anchor)
s=s.replace('update_callback(!apollo_config.update);','/* BX uses explicit package updates. */')
p.write_text(s)
p=apollo/'Makefile';s=p.read_text().replace('TITLE       := Apollo Save Tool','TITLE       := BX World Bridge').replace('VERSION     := 02.50','VERSION     := 03.51').replace('APOL00004','BXWB00001').replace('APOLLO0000000PS4','BXWORLDBRIDGE001');p.write_text(s)
# Preserve the upstream credits and license while separating this fork's data.
for p in (apollo/'include').glob('*.h'):
    s=p.read_text();changed=s.replace('/data/apollo','/data/bx-world/apollo').replace('APOL00004','BXWB00001')
    if s!=changed:p.write_text(changed)
shutil.copy(root/'README.md',apollo/'BX-README.md')
print('BX World Bridge native overlay applied; embedded page:',len(page),'bytes')

