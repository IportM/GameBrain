import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from prepare_dissection_mesh import prepare
from prepare_bradipho import prepare_collection, surface_sources


def fixture(root, stage="01"):
    source = root / f"spc-01_hem-R_epo-{stage}_dissection.ply"
    header = ("ply\nformat binary_little_endian 1.0\ncomment TextureFile old-photo.jpg\n"
              "element vertex 4\nproperty float x\nproperty float y\nproperty float z\n"
              "element face 2\nproperty list uchar int vertex_indices\nproperty list uchar float texcoord\nend_header\n")
    positions = np.array([[10, 20, 30], [11, 20, 30], [11, 21, 30], [10, 21, 30]], dtype="<f4")
    faces = [[0, 1, 2], [0, 2, 3]]
    uv = [[0, 0, .4, 0, .4, .4], [.6, .6, 1, 1, .6, 1]]
    body = b"".join(struct.pack("<BiiiBffffff", 3, *face, 6, *texcoord) for face, texcoord in zip(faces, uv))
    source.write_bytes(header.encode() + positions.tobytes() + body)
    Image.new("RGB", (8, 8), (180, 90, 40)).save(source.with_suffix(".jpg"))
    return source, positions, np.array(faces), np.array(uv).reshape(2, 3, 2)


class BraDiPhoTests(unittest.TestCase):
    def test_ply_full_preserves_triangle_corners_uv_seams_and_original_photo(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            source, positions, faces, uv = fixture(root)
            originals = {path.name: path.read_bytes() for path in root.iterdir()}
            report = prepare(source, source.with_suffix(".jpg"), root / "prepared")
            mesh = next(iter(trimesh.load_scene(root / "prepared/model.glb", process=False).geometry.values()))
            np.testing.assert_allclose(mesh.vertices[mesh.faces], positions[faces], atol=1e-6)
            np.testing.assert_allclose(mesh.visual.uv[mesh.faces], uv, atol=1e-6)
            self.assertEqual(len(mesh.vertices), 6)
            self.assertEqual(report["triangles"], 2)
            self.assertEqual(report["texture_sha256"], hashlib.sha256(originals[source.with_suffix('.jpg').name]).hexdigest())
            data = (root / "prepared/model.glb").read_bytes()
            self.assertIn(originals[source.with_suffix('.jpg').name], data)
            for name, value in originals.items():
                self.assertEqual((root / name).read_bytes(), value)

    @unittest.skipUnless(importlib.util.find_spec("pymeshlab"), "Optional preview dependency")
    def test_collection_prepares_previews_resumes_and_preserves_sources(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            source, _, _, _ = fixture(root, "08")
            original = source.read_bytes()
            prepare_collection(root)
            folder = root / "prepared/spc-01/stages/08"
            from prepare_dissection_all_closures import prepare_folder
            model_bytes = (folder / "model.glb").read_bytes()
            summary = prepare_folder(folder, "08")
            self.assertGreater(summary["closed"], 0)
            closure_bytes = (folder / "closure.json").read_bytes()
            self.assertEqual((folder / "model.glb").read_bytes(), model_bytes)
            for path in [folder, folder / "preview"]:
                report = json.loads((path / "manifest.json").read_text())
                self.assertEqual(report["specimen"], "bradipho-01")
                self.assertEqual(report["hemisphere"], "right")
                self.assertEqual(report["bradipho_preparation"], 1)
                np.testing.assert_allclose(report["bounds"], [[10, 20, 30], [11, 21, 30]])
            with patch("prepare_bradipho.prepare", side_effect=AssertionError("Already prepared")):
                prepare_collection(root)
            self.assertEqual((folder / "closure.json").read_bytes(), closure_bytes)
            self.assertEqual(source.read_bytes(), original)

    def test_inventory_rejects_missing_photo_and_duplicate_epochs(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            with self.assertRaisesRegex(ValueError, "No extracted"):
                surface_sources(root)
            source, _, _, _ = fixture(root)
            source.with_suffix(".jpg").unlink()
            with self.assertRaisesRegex(ValueError, "Missing photograph"):
                surface_sources(root)
            Image.new("RGB", (8, 8)).save(source.with_suffix(".jpg"))
            duplicate = root / "duplicate"; duplicate.mkdir()
            fixture(duplicate)
            with self.assertRaisesRegex(ValueError, "duplicate"):
                surface_sources(root)


if __name__ == "__main__":
    unittest.main()
