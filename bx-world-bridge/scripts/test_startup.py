"""Run the safe entry point and real legacy upload reader with sanitizers."""
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
dbglogger = Path(sys.argv[1]).resolve()
native = root / 'native'
flags = ['clang', '-Wall', '-Wextra', '-Werror', '-fsanitize=address,undefined',
         '-I', str(native), '-I', str(dbglogger)]

with tempfile.TemporaryDirectory(prefix='bx-startup-') as folder:
    work = Path(folder)
    data = work / 'data'
    safe = work / 'safe'
    subprocess.run([*flags, f'-DBX_DIAG_ROOT="{data}"', '-DBX_SAFE_BOOT',
                    str(native / 'bx_startup.c'), str(native / 'bx_safe_main.c'),
                    '-o', str(safe)], check=True)
    subprocess.run([str(safe)], check=True)
    log = data / 'startup-safe.log'
    expected = '5.1.0-alpha2\nsafe_complete\n'
    assert log.read_text() == expected
    for directory in ('history', 'backups', 'jobs', 'transfers'):
        (data / directory).mkdir()
        (data / directory / 'original').write_bytes(b'preserve')
    barrier = data / 'startup-safe.log.tmp'
    barrier.symlink_to(data / 'history' / 'original')
    assert subprocess.run([str(safe)]).returncode == 1
    assert log.read_text() == expected
    barrier.unlink()
    subprocess.run([str(safe)], check=True)
    assert log.read_text() == expected and not barrier.exists()
    for directory in ('history', 'backups', 'jobs', 'transfers'):
        assert (data / directory / 'original').read_bytes() == b'preserve'

    source = (native / 'bx_world.c').read_text()
    reader = source[source.index('static int receive_zip('):source.index('/* Sort names once')]
    harness = work / 'legacy.c'
    harness.write_text(r'''
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "bx_web_abi.h"

#define BX_MAX_ZIP (256ULL * 1024 * 1024)
static size_t remaining, progress, calls;
static int oversized;

int web_body_read(web_request_t *request, void *buffer, size_t length)
{
    assert(request->method == WEB_METHOD_POST && length == 8192);
    calls++;
    if (oversized)
        return (int)length + 1;
    size_t count = remaining < length ? remaining : length;
    memset(buffer, 'A', count);
    remaining -= count;
    return (int)count;
}
static void bx_state_progress(size_t count) { progress += count; }
static int write_all(FILE *file, const void *data, size_t count)
{
    return fwrite(data, 1, count, file) == count;
}
''' + reader + r'''
int main(int argc, char **argv)
{
    assert(argc == 2);
    web_request_t req = {.method = WEB_METHOD_POST, .content_length = 16385};
    remaining = (size_t)req.content_length;
    assert(receive_zip(&req, argv[1]));
    assert(progress == 16385 && calls == 3);
    FILE *f = fopen(argv[1], "rb");
    assert(f && fseek(f, 0, SEEK_END) == 0 && ftell(f) == 16385);
    assert(fclose(f) == 0);
    remaining = 20;
    assert(!receive_zip(&req, argv[1]));
    assert(unlink(argv[1]) == 0);
    req.content_length = BX_MAX_ZIP + 1;
    calls = 0;
    assert(!receive_zip(&req, argv[1]) && calls == 0 && access(argv[1], F_OK));
    req.content_length = 1;
    oversized = 1;
    assert(!receive_zip(&req, argv[1]));
    return 0;
}
''')
    legacy = work / 'legacy'
    subprocess.run([*flags, str(harness), '-o', str(legacy)], check=True)
    subprocess.run([str(legacy), str(work / 'upload.zip')], check=True)

print('Safe boot, checkpoint persistence, dbglogger ABI and bounded legacy upload passed with ASan/UBSan.')

# Compile the actual connection screen against a small SDL/pad/font mock.
# Assert that first-frame rendering and error checkpoints do not use MsgDialog.
source = (native / 'bx_world.c').read_text()
screen = source[source.index('static int bx_connection_screen('):source.index('int bx_world_open(list_t* saves)')]
assert 'show_message' not in screen and 'sceMsgDialog' not in screen
with tempfile.TemporaryDirectory(prefix='bx-screen-') as folder:
    work = Path(folder)
    harness = work / 'screen.c'
    harness.write_text(r'''
#include <assert.h>
#include <stdio.h>
#include <string.h>
#define BX_VERSION "5.1.0-alpha2"
#include "bx_state.h"
#define BX_PORT 8087
int bx_state_snapshot(bx_record* r){r->phase=BX_COPYING;r->done=10;r->total=20;return 1;}
unsigned bx_percent(const bx_record* r){(void)r;return 72;}
const char* bx_phase_name(unsigned p){(void)p;return "copying";}
#define font_adonais_regular 0
#define FONT_ALIGN_LEFT 0
#define APP_FONT_COLOR 0xFFFFFF00u
#define ORBIS_PAD_BUTTON_CIRCLE 1
#define ORBIS_PAD_BUTTON_SQUARE 2
#define ORBIS_PAD_BUTTON_UP 4
#define ORBIS_PAD_BUTTON_DOWN 8
#define ORBIS_PAD_BUTTON_CROSS 16
typedef struct {char model[32];char id[33];int status;} bx_native_task;
typedef unsigned long bx_mock_thread;
#define pthread_t bx_mock_thread
static int pthread_create(bx_mock_thread* t,void* a,void*(*f)(void*),void* arg){(void)t;(void)a;(void)f;(void)arg;return 1;}
static int pthread_join(bx_mock_thread t,void* a){(void)t;(void)a;return 0;}
static void* bx_native_backup(void* arg){return arg;}
static int bx_native_world(size_t* i,int d,char* n,size_t c,char* id,size_t ic,size_t* count){(void)i;(void)d;(void)n;(void)c;(void)id;(void)ic;*count=0;return 1;}
static void* renderer;
static char bx_key[33] = "0123456789abcdef0123456789abcdef";
static const char* stage;
static int frames, fail_clear, saw_address, saw_code, saw_progress, pad_calls, pad_fail, lock_busy;
static int bx_lock;
static int pthread_mutex_trylock(int* m){(void)m;return lock_busy;}
static int pthread_mutex_unlock(int* m){(void)m;return 0;}
static int bx_checkpoint(const char* s){stage=s;return 1;}
static void SetCurrentFont(int n){(void)n;}
static void SetFontAlign(int n){(void)n;}
static void SetFontColor(unsigned int c,unsigned int b){(void)c;(void)b;}
static void SetFontSize(int x,int y){(void)x;(void)y;}
static void DrawString(int x,int y,const char* s){(void)x;(void)y;if(!strcmp(s,"http://192.168.1.5:8087"))saw_address=1;if(!strcmp(s,"Codigo: 0123456789abcdef0123456789abcdef"))saw_code=1;if(strstr(s,"Copiando")&&strstr(s,"72%"))saw_progress=1;}
static int SDL_SetRenderDrawColor(void* r,int a,int b,int c,int d){(void)r;(void)a;(void)b;(void)c;(void)d;return 0;}
static int SDL_RenderClear(void* r){(void)r;return fail_clear?-1:0;}
static void SDL_RenderPresent(void* r){(void)r;frames++;}
static int orbisPadUpdate(void){pad_calls++;return pad_fail && pad_calls==1?-1:0;}
static int orbisPadGetButtonPressed(int b){return b==1&&frames>=2;}
static void SDL_Delay(int n){assert(n==100);}
''' + screen + r'''
int main(void){
    assert(!bx_connection_screen("192.168.1.5") && !strcmp(stage,"screen_no_renderer"));
    renderer=&frames;fail_clear=1;
    assert(!bx_connection_screen("192.168.1.5") && !strcmp(stage,"screen_render_error"));
    fail_clear=0;
    assert(bx_connection_screen("192.168.1.5") && !strcmp(stage,"screen_closed"));
    assert(frames==2 && saw_address && saw_code && saw_progress);
    frames=0;pad_calls=0;pad_fail=1;
    assert(bx_connection_screen("192.168.1.5") && !strcmp(stage,"screen_closed"));
    assert(frames==2 && pad_calls==2);
    return 0;
}
''')
    binary = work / 'screen'
    subprocess.run([*flags, str(harness), '-o', str(binary)], check=True)
    subprocess.run([str(binary)], check=True)
print('Connection screen mock: rendering, input, missing renderer and draw failure passed.')

# Import diagnostics use their own durable file and preserve the startup log.
with tempfile.TemporaryDirectory(prefix='bx-import-trace-') as folder:
    work=Path(folder)
    data=work/'data'
    harness=work/'trace.c'
    harness.write_text(r'''
#include <assert.h>
#include "bx_startup.h"
int main(void){
    assert(bx_checkpoint("screen_running"));
    assert(bx_import_checkpoint("receipt_create"));
    assert(bx_import_checkpoint("body_receive"));
    assert(!bx_import_checkpoint("invalid secret"));
    return 0;
}
''')
    binary=work/'trace'
    subprocess.run([*flags, f'-DBX_DIAG_ROOT="{data}"', str(native/'bx_startup.c'),str(harness),'-o',str(binary)],check=True)
    subprocess.run([str(binary)],check=True)
    assert (data/'startup-legacy.log').read_text()=='5.1.0-alpha2\nscreen_running\n'
    assert (data/'import.log').read_text()=='5.1.0-alpha2\nbody_receive\n'
print('Independent import trace persistence passed.')
