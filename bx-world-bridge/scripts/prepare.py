"""Overlay the BX adapter onto an exact Apollo checkout before building."""
from pathlib import Path
import shutil,sys,base64,re
root=Path(__file__).resolve().parents[1]
apollo=Path(sys.argv[1]).resolve()

def replace_once(text, anchor, replacement):
    if text.count(anchor) != 1:
        raise SystemExit(f'Expected one Apollo integration anchor: {anchor!r}')
    return text.replace(anchor, replacement)

if sys.argv[2:] == ['--safe']:
    for name in ('bx_safe_main.c', 'bx_startup.c'):
        shutil.copyfile(root/'native'/name, apollo/'source'/name)
    shutil.copyfile(root/'native/bx_startup.h', apollo/'include/bx_startup.h')
    p=apollo/'Makefile'
    make=p.read_text()
    for before, after in (
        ('BX World Bridge\n', 'BX World Bridge Safe\n'),
        ('TITLE_ID    := BXWB00001', 'TITLE_ID    := BXWB00002'),
        ('IV0000-BXWB00001_', 'IV0000-BXWB00002_'),
        ('BXWORLDBRIDGE001', 'BXWORLDBRIDGE002'),
        ('$(wildcard $(PROJDIR)/*.c)', 'source/bx_safe_main.c source/bx_startup.c'),
        ('$(wildcard $(PROJDIR)/*.cpp)', ''),
        ('$(wildcard assets/**/*)', ''),
        ('$(wildcard sce_module/*)', 'sce_module/libc.prx'),
    ):
        make = replace_once(make, before, after)
    start = make.index('LIBS        :=')
    end = make.index('# Additional compile flags.', start)
    make = make[:start] + 'LIBS        := -lc -lkernel\n\n' + make[end:]
    make = replace_once(make, '-D__PS4__', '-D__PS4__ -DBX_SAFE_BOOT')
    p.write_text(make)
    sys.exit()
if sys.argv[2:]:
    raise SystemExit('Usage: prepare.py APOLLO_CHECKOUT [--safe]')
# Generate a crisp geometric mark at full resolution, not an enlarged JPEG.
from PIL import Image, ImageDraw
import io
art=Image.new('RGB',(2048,2048),'#091614')
draw=ImageDraw.Draw(art)
draw.rounded_rectangle((128,128,1920,1920),radius=300,fill='#142c26',outline='#31594a',width=24)
draw.polygon([(1024,220),(1690,604),(1690,1375),(1024,1760),(358,1375),(358,604)],fill='#0c211d',outline='#65b87b')
draw.polygon([(1024,220),(1690,604),(1024,988),(358,604)],fill='#32644d')
draw.polygon([(358,604),(1024,988),(1024,1760),(358,1375)],fill='#203d32')
draw.polygon([(1024,988),(1690,604),(1690,1375),(1024,1760)],fill='#142e27')
draw.polygon([(525,780),(820,780),(945,900),(945,1010),(870,1080),(965,1170),(965,1350),(845,1470),(525,1470)],fill='#bbff79')
draw.rectangle((650,905,805,1020),fill='#203d32')
draw.rectangle((650,1150,825,1340),fill='#203d32')
draw.polygon([(1055,780),(1205,780),(1330,1010),(1455,780),(1605,780),(1410,1120),(1610,1470),(1450,1470),(1330,1230),(1200,1470),(1045,1470),(1250,1120)],fill='#bbff79')
for name in ('icon0.png','icon0_4k.png'):
    dest=apollo/'sce_sys'/name
    with Image.open(dest) as old:
        size=old.size
    art.resize(size,getattr(Image,'Resampling',Image).LANCZOS).save(dest,format='PNG',optimize=True)
    print(f'BX geometric artwork 2048x2048 -> {size}; {name}')
preview=io.BytesIO()
art.resize((256,256),getattr(Image,'Resampling',Image).LANCZOS).save(preview,format='PNG',optimize=True)
logo=base64.b64encode(preview.getvalue()).decode('ascii')
core=(root/'web/core.js').read_text()
page=(root/'web/index.html').read_text().replace('__BX_ICON_DATA__',logo).replace('/* CORE_PLACEHOLDER */',core).replace('/* CLIENT_PLACEHOLDER */',(root/'web/client.js').read_text()).replace('/* UI_PLACEHOLDER */',(root/'web/ui.js').read_text()).encode()
(apollo/'BX-World-Bridge-editor.html').write_bytes(page)
header='/* Generated web UI. SPDX-License-Identifier: GPL-3.0-or-later */\nstatic const unsigned char bx_world_page[] = {\n'
header+='\n'.join(','.join(str(x) for x in page[p:p+32])+',' for p in range(0,len(page),32))
header+='\n};\nstatic const unsigned long bx_world_page_len = sizeof(bx_world_page);\n'
(apollo/'include/bx_world_page.h').write_text(header)
for item in (root/'native').iterdir():
    if item.suffix in ('.c','.h') and item.stem not in ('bx_transfer', 'bx_safe_main'):shutil.copy(item,apollo/('source' if item.suffix=='.c' else 'include')/item.name)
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
start='''\t/* BX opens its local receiver after all Apollo services are initialized. */
\t{
\t\tchar bx_db_path[256];
\t\tsnprintf(bx_db_path, sizeof(bx_db_path), SAVES_DB_PATH, apollo_config.user_id);
\t\tbx_checkpoint("save_index_read");
\t\tlist_t* bx_saves = ReadUserList(bx_db_path);
\t\tbx_run_ok = bx_world_open(bx_saves);
\t\tif (bx_run_ok) bx_checkpoint("save_index_release");
\t\tif (bx_saves) UnloadGameList(bx_saves);
\t\tclose_app = 1;
\t}
'''
s=replace_once(s, '#include "saves.h"', '#include "saves.h"\n#include "bx_world.h"\n#include "bx_startup.h"')
s=replace_once(s, anchor, start+anchor)
s=replace_once(s, 's32 main(s32 argc, const char* argv[])\n{',
               's32 main(s32 argc, const char* argv[])\n{\n\tbx_checkpoint("main_enter");\n\tint bx_run_ok = 0;')
for anchor, stage in (
    ('// Initialize SDL functions', 'sdl_init'),
    ('initInternal();', 'system_modules'),
    ('http_init();', 'http_init'),
    ('initPad();', 'pad_init'),
    ('// Initialize audio output library', 'audio_init'),
    ('// Create a window context', 'sdl_window'),
    ('// Create a renderer (OpenGL ES2)', 'sdl_renderer'),
    ('// Initialize jailbreak', 'platform_init'),
    ('// Load freetype', 'freetype_load'),
    ('// Load MsgDialog', 'dialog_load'),
    ('// Load texture', 'menu_textures'),
    ('initLocalization();', 'localization'),
    ('load_app_settings(&apollo_config);', 'settings_load'),
    ('// Unpack application data on first run', 'application_data'),
    ('// dedicated to Leon & Luna ~ in loving memory', 'splash'),
    ('// Start BGM audio thread', 'audio_thread'),
    ('Draw_MainMenu_Ani();', 'menu_animation'),
    ('if (apollo_config.doAni)\n\t\tdrawEndLogo();', 'shutdown'),
    ('orbisPadFinish();', 'pad_shutdown'),
):
    guard = 'if (bx_run_ok) ' if stage in ('shutdown', 'pad_shutdown') else ''
    s=replace_once(s, '\t'+anchor, f'\t{guard}bx_checkpoint("{stage}");\n\t'+anchor)
s=replace_once(s, '\torbisPadFinish();', '\torbisPadFinish();\n\tif (bx_run_ok) bx_checkpoint("legacy_complete");')
s=s.replace('update_callback(!apollo_config.update);','/* BX uses explicit package updates. */')
# The bridge never uses Apollo background music or decorative animations.
# Keep the normal receiver libraries and saved data; avoid unrelated audio
# initialization/threads and the corresponding close on an unopened handle.
audio_start=s.index('\t// Initialize audio output library')
audio_end=s.index('\t// Create a window context',audio_start)
# Preserve the checkpoint for the window, inserted above.
audio_end=s.rfind('\tbx_checkpoint("sdl_window");',audio_start,audio_end)
assert audio_end>=audio_start
s=s[:audio_start]+s[audio_end:]
s=replace_once(s,'\tbx_checkpoint("audio_init");\n','')
s=replace_once(s,'\tsceAudioOutClose(audio);','\tif (audio > 0) sceAudioOutClose(audio);')
s=replace_once(s,'\tSDL_CreateThread(&LoadSounds, "audio_thread", NULL);','\t/* BX: no background music thread. */')
s=replace_once(s,'\tDraw_MainMenu_Ani();','\t/* BX: no menu animation. */')
s=replace_once(s,'\tdrawSplashLogo(1);','\t/* BX: no splash animation. */')
s=replace_once(s,'\tdrawSplashLogo(-1);','\t/* BX: no splash animation. */')
s=replace_once(s,'\tif (apollo_config.doAni)\n\t\tdrawEndLogo();','\t/* BX: no exit animation. */')
s=replace_once(s,'\tinitInternal();','\tif (!initInternal()) { bx_checkpoint("system_modules_error"); return -1; }')
s=replace_once(s,'\tinitPad();','\tif (!initPad()) { bx_checkpoint("pad_init_error"); return -1; }')

p.write_text(s)
p=apollo/'Makefile';s=p.read_text().replace('TITLE       := Apollo Save Tool','TITLE       := BX World Bridge').replace('APOL00004','BXWB00001').replace('APOLLO0000000PS4','BXWORLDBRIDGE001')
s,n=re.subn(r'(?m)^VERSION[ \t]*:=[ \t]*[^\r\n]+$', 'VERSION     := 05.14', s)
assert n==1, 'Expected exactly one VERSION declaration'
p.write_text(s)
(apollo/'sce_sys/param.sfo').unlink(missing_ok=True)
# Preserve the upstream credits and license while separating this fork's data.
for p in (apollo/'include').glob('*.h'):
    s=p.read_text();changed=s.replace('/data/apollo','/data/bx-world/apollo').replace('APOL00004','BXWB00001')
    if s!=changed:p.write_text(changed)
shutil.copy(root/'README.md',apollo/'BX-README.md')
print('BX World Bridge native overlay applied; embedded page:',len(page),'bytes')
