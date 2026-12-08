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
    expected = '4.0.0-candidate\nsafe_complete\n'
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
    reader = source[source.index('static int receive_zip('):source.index('/* Flat archive:')]
    harness = work / 'legacy.c'
    harness.write_text(r'''
#include <assert.h>
#include <stdio.h>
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
