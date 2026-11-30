from pathlib import Path
import tempfile
import unittest

from diagnostics import verify_site


class BinarySourceVerificationTests(unittest.TestCase):
    def test_supplied_plugins_have_the_reviewed_blob_identities(self):
        for name in verify_site.NATIVE_PLUGIN_BLOBS:
            rel = Path('native-phantomhen/installer/assets/prx') / name
            self.assertTrue(verify_site.check_native_binary(rel, verify_site.ROOT / rel))

    def test_modified_plugin_is_rejected(self):
        rel = Path('native-phantomhen/installer/assets/prx/plugin_loader.prx')
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / rel.name
            path.write_bytes((verify_site.ROOT / rel).read_bytes() + b'changed')
            with self.assertRaises(ValueError):
                verify_site.check_native_binary(rel, path)

    def test_compiled_payload_matches_its_manifest(self):
        rel = Path('native-phantomhen/artifacts/phantomhen-1352.bin')
        self.assertTrue(verify_site.check_native_binary(rel, verify_site.ROOT / rel))

    def test_unregistered_binary_is_not_exempted_from_text_checks(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'unknown.bin'
            path.write_bytes(bytes([255]))
            self.assertFalse(verify_site.check_native_binary(Path('unknown.bin'), path))


if __name__ == '__main__':
    unittest.main()
