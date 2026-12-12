"""Prevent accidental appearance changes in BX-HEN's checked-in pages and themes.

The reviewed visual baseline remains byte-for-byte for all HTML/CSS sources.
The sole allowlisted non-visual exception is the BX-HEN lifecycle diagnostics
script include: it must occur exactly once and its local asset must exist.
Any other markup, graphics, menu or layout change still requires review.
"""
import hashlib
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "diagnostics/visual-baseline.json"
LIFECYCLE_INCLUDE = b'<script src="./lifecycle.js"></script>\n'


class VisualBaselineTests(unittest.TestCase):
    def test_html_and_css_match_approved_appearance(self):
        baseline = json.loads(SOURCE.read_text(encoding="utf-8"))
        self.assertEqual(baseline["schema_version"], 1)
        wanted = baseline["files"]
        self.assertGreaterEqual(len(wanted), 14)
        actual = {
            str(path.relative_to(ROOT))
            for path in (ROOT / "overrides").rglob("*")
            if path.is_file() and path.suffix in (".html", ".css")
        }
        self.assertEqual(actual, set(wanted), "Added/removed visual sources require explicit review")
        for name, expected_sha in wanted.items():
            data = (ROOT / name).read_bytes()
            if name == "overrides/bx-hen-site/index.html":
                self.assertEqual(
                    data.count(LIFECYCLE_INCLUDE), 1,
                    "The lifecycle diagnostics include must appear exactly once",
                )
                self.assertTrue(
                    (ROOT / "overrides/bx-hen-site/lifecycle.js").is_file(),
                    "The referenced lifecycle diagnostics asset must exist",
                )
                data = data.replace(LIFECYCLE_INCLUDE, b"", 1)
            blob_sha = hashlib.sha1(
                b"blob " + str(len(data)).encode("ascii") + bytes([0]) + data
            ).hexdigest()
            with self.subTest(file=name):
                self.assertEqual(blob_sha, expected_sha, "Visual source changed without approval")
