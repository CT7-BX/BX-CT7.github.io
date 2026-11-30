import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import authorized_hens


class NativePhantomHenManifestTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.folder = self.root / 'native-phantomhen/artifacts'
        self.folder.mkdir(parents=True)
        self.data = b'\xe9' + b'\0' * 4095
        self.metadata = dict(filename='phantomhen-1352.bin', firmwares=['13.52'],
                             size=len(self.data), sha256=hashlib.sha256(self.data).hexdigest())
        self.ctx = patch.object(authorized_hens, '__file__', str(self.root / 'authorized_hens.py'))
        self.ctx.start()
        self.addCleanup(self.ctx.stop)

    def write_fixture(self):
        (self.folder / 'phantomhen-1352.bin').write_bytes(self.data)
        (self.folder / 'manifest.json').write_text(json.dumps(self.metadata))

    def test_missing_payload_stops_packaging(self):
        with self.assertRaises(RuntimeError):
            authorized_hens.native_component()

    def test_component_is_restricted_to_1352(self):
        self.write_fixture()
        component = authorized_hens.native_component()
        self.assertEqual(component['firmwares'], ['13.52'])
        self.assertEqual(component['id'], 'PhantomHEN1352')

    def test_rejects_tampering_wrong_firmware_size_and_entry(self):
        for field, value in [('sha256', '0' * 64), ('firmwares', ['14.02']),
                             ('size', 4097), ('filename', 'other.bin')]:
            with self.subTest(field=field):
                original = self.metadata[field]
                self.metadata[field] = value
                self.write_fixture()
                with self.assertRaises(ValueError):
                    authorized_hens.native_component()
                self.metadata[field] = original
        self.data = b'\0' * 4096
        self.metadata['sha256'] = hashlib.sha256(self.data).hexdigest()
        self.write_fixture()
        with self.assertRaises(ValueError):
            authorized_hens.native_component()


if __name__ == '__main__':
    unittest.main()
