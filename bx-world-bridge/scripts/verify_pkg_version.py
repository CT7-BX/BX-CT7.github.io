"""Reject packages whose generated SFO contains a stale version."""
import struct
import sys
from pathlib import Path

data = Path(sys.argv[1]).read_bytes()
expected = sys.argv[2]
if len(data) < 20 or data[:4] != b'\x00PSF':
    raise SystemExit('Invalid SFO header')
_, key_base, data_base, count = struct.unpack_from('<IIII', data, 4)
if not 20 + count * 16 <= key_base <= data_base <= len(data):
    raise SystemExit('Invalid SFO table')
values = {}
for i in range(count):
    key, fmt, length, maximum, offset = struct.unpack_from('<HHIII', data, 20 + i * 16)
    start = key_base + key
    end = data.find(b'\x00', start, data_base)
    if end < 0 or length > maximum or data_base + offset + maximum > len(data):
        raise SystemExit('Invalid SFO entry')
    name = data[start:end].decode('ascii')
    if name in ('APP_VER', 'VERSION'):
        values[name] = data[data_base+offset:data_base+offset+length].rstrip(b'\x00').decode('ascii')
for name in ('APP_VER', 'VERSION'):
    if values.get(name) != expected:
        raise SystemExit(f'{name}: expected {expected}, got {values.get(name)}')
print('Verified SFO APP_VER and VERSION:', expected)
