import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import hen_updates


class HenUpdateTests(unittest.TestCase):
    def run_case(self, wrong_old=False, invalid_new=False):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            originals = {
                'includes/payloads/HEN/a.bin': b'\xe9' + b'a' * 80,
                'includes/payloads/Bins/b.elf': b'\x7fELF\x02\x01' + b'b' * 80,
            }
            refreshed = {
                'includes/payloads/HEN/a.bin': (b'\x00' if invalid_new else b'\xe9') + b'c' * 80,
                'includes/payloads/Bins/b.elf': b'\x7fELF\x02\x01' + b'd' * 80,
            }
            updates = {}
            for name, raw in originals.items():
                target = root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(raw)
                updates[name] = (hen_updates.gitblob(raw), hen_updates.gitblob(refreshed[name]))
            if wrong_old:
                last = list(updates)[-1]
                updates[last] = ('0' * 40, updates[last][1])
            chain = root / 'src/chain.js'
            chain.parent.mkdir()
            chain.write_bytes(b'unchanged kernel source\n')

            def download(stage, repository, revision, assets):
                self.assertEqual(repository, 'ArabPixel/WebKitty')
                self.assertEqual(revision, hen_updates.REVISION)
                for name, (destination, expected) in assets.items():
                    self.assertEqual(expected, hen_updates.gitblob(refreshed[name]))
                    path = stage / destination
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(refreshed[name])

            with patch.object(hen_updates, 'UPDATES', updates), patch.object(hen_updates, 'download_selected', download):
                if wrong_old or invalid_new:
                    with self.assertRaises(ValueError):
                        hen_updates.prepare(root)
                    for name, raw in originals.items():
                        self.assertEqual((root / name).read_bytes(), raw)
                    self.assertFalse((root / 'hen-updates.json').exists())
                else:
                    metadata = hen_updates.prepare(root)
                    self.assertEqual(metadata, json.loads((root / 'hen-updates.json').read_text()))
                    for name, raw in refreshed.items():
                        self.assertEqual((root / name).read_bytes(), raw)
                        self.assertEqual(metadata['files'][name]['sha256'], hashlib.sha256(raw).hexdigest())
                        self.assertEqual(metadata['files'][name]['previous_blob'], updates[name][0])
                        self.assertEqual(metadata['files'][name]['blob'], updates[name][1])
                        self.assertEqual(metadata['files'][name]['size'], len(raw))
            self.assertEqual(chain.read_bytes(), b'unchanged kernel source\n')
            self.assertFalse((root / '.bx-hen-refresh').exists())

    def test_pinned_cohort_metadata_and_kernel_preservation(self):
        self.run_case()

    def test_wrong_previous_identity_prevents_partial_update(self):
        self.run_case(wrong_old=True)

    def test_invalid_hen_entry_prevents_partial_update(self):
        self.run_case(invalid_new=True)


if __name__ == '__main__':
    unittest.main()
