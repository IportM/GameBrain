import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from package_bradipho_data import package_data, digest


class BraDiPhoDataPackageTests(unittest.TestCase):
    def test_only_prepared_reference_files_and_notices_are_packaged(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            for specimen, side in (("01", "R"), ("02", "L")):
                pilot = root / "Bradipho/prepared" / f"spc-{specimen}" / "pilot"
                pilot.mkdir(parents=True)
                (pilot / "model.glb").write_bytes(b"synthetic reference")
                (pilot / "manifest.json").write_text(json.dumps({"specimen": specimen}))
                (pilot / "unrelated.secret").write_text("must not be published")
                for family in ("epo-all_dissection", "epo-all_annotation", "tractography"):
                    folder = root / "Bradipho" / f"spc-{specimen}_hem-{side}_{family}" / "LICENSE"
                    folder.mkdir(parents=True)
                    (folder / "LICENSE.md").write_text("Synthetic licence")
                    (folder / "THIRD_PARTY_NOTICES.md").write_text("Synthetic notice")
            manifest = package_data(root)
            self.assertEqual(len(manifest["archives"]), 1)
            archive = manifest["archives"][0]
            path = root / ".tmp-registration/bradipho-data-v1" / archive["name"]
            self.assertEqual(digest(path), archive["sha256"])
            with zipfile.ZipFile(path) as zip:
                self.assertEqual(set(zip.namelist()), {item["path"] for item in archive["files"]})
                self.assertFalse(any("secret" in name for name in zip.namelist()))
                self.assertIn("spc-02/licenses/tractography/THIRD_PARTY_NOTICES.md", zip.namelist())
                self.assertEqual(zip.read("spc-01/pilot/model.glb"), b"synthetic reference")
            self.assertTrue((root / "web/data/bradipho-v1.json").is_file())

    def test_missing_reference_surface_prevents_publishing_an_empty_dataset(self):
        with tempfile.TemporaryDirectory() as temporary:
            with self.assertRaisesRegex(ValueError, "Prepare specimen"):
                package_data(Path(temporary))
