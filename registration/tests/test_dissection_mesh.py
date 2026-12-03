import contextlib
import hashlib
import io
import importlib.util
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from prepare_dissection_mesh import prepare, preview_scene
from preparation_timings import PreparationTimings


class DissectionMeshTests(unittest.TestCase):
    @unittest.skipUnless(importlib.util.find_spec("pymeshlab"), "Install requirements-dissection.txt for offline preview tests")
    def test_textured_decimation_reduces_faces_without_recentering_the_surface(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            image = Image.new("RGB", (8, 8), (170, 85, 42))
            image.save(root / "surface.jpg")
            (root / "surface.mtl").write_text("newmtl photo\nKd 1 1 1\nmap_Kd surface.jpg\n")
            lines = ["mtllib surface.mtl", "usemtl photo"]
            width = 17
            for y in range(width):
                for x in range(width):
                    lines.extend([f"v {10+x} {20+y} 30", f"vt {x/16} {y/16}"])
            for y in range(width - 1):
                for x in range(width - 1):
                    a = y * width + x + 1
                    b, c, d = a + 1, a + width, a + width + 1
                    lines.extend([f"f {a}/{a} {b}/{b} {d}/{d}", f"f {a}/{a} {d}/{d} {c}/{c}"])
            (root / "surface.obj").write_text("\n".join(lines))
            timings = PreparationTimings()
            scene, bounds, original_triangles = preview_scene(root / "surface.obj", image, target=100, timings=timings)
            self.assertEqual([entry["name"] for entry in timings.stages], ["Preview: read OBJ", "Preview: decimate geometry", "Preview: rebuild UV seams"])
            self.assertEqual(original_triangles, 512)
            self.assertLess(sum(len(mesh.faces) for mesh in scene.geometry.values()), 512)
            np.testing.assert_allclose(bounds, [[10, 20, 30], [26, 36, 30]])
            for mesh in scene.geometry.values():
                self.assertTrue(np.isfinite(mesh.visual.uv).all())
                self.assertGreaterEqual(mesh.vertices[:, 0].min(), 10)
                self.assertLessEqual(mesh.vertices[:, 0].max(), 26)

    @unittest.skipUnless(importlib.util.find_spec("pymeshlab"), "Install requirements-dissection.txt for offline preview tests")
    def test_preview_keeps_coordinates_and_corner_uvs_without_changing_originals(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            Image.new("RGB", (4096, 2048), (170, 85, 42)).save(root / "surface.jpg")
            (root / "surface.mtl").write_text("newmtl photo\nKd 1 1 1\nmap_Kd surface.jpg\n")
            (root / "surface.obj").write_text(
                "mtllib surface.mtl\nusemtl photo\n"
                "v 10 20 30\nv 11 20 30\nv 11 21 30\nv 10 21 30\n"
                "vt 0 0\nvt .4 0\nvt .4 .4\nvt .6 .6\nvt 1 1\nvt .6 1\n"
                "f 1/1 2/2 3/3\nf 1/4 3/5 4/6\n")
            original = {path.name: path.read_bytes() for path in root.iterdir()}
            report = prepare(root / "surface.obj", root / "surface.jpg", root / "preview", "08b", preview=True)
            self.assertTrue(report["simplified"])
            self.assertTrue(report["texture_recompressed"])
            self.assertEqual(report["texture_size"], [2048, 1024])
            self.assertEqual(report["source_texture_sha256"], hashlib.sha256(original["surface.jpg"]).hexdigest())
            self.assertEqual(report["model_url"], "/api/dissection/stages/08b/preview.glb")
            recovered = trimesh.load_scene(root / "preview/model.glb", process=False)
            np.testing.assert_allclose(recovered.bounds, [[10, 20, 30], [11, 21, 30]])
            mesh = next(iter(recovered.geometry.values()))
            self.assertEqual(len(mesh.vertices), 6)
            for name, data in original.items():
                self.assertEqual((root / name).read_bytes(), data)

    def test_full_geometry_uv_and_original_jpeg_are_preserved(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            image = Image.new("RGB", (8, 8), (170, 85, 42))
            image.save(root / "surface.jpg", quality=97)
            original = (root / "surface.jpg").read_bytes()
            (root / "surface.mtl").write_text("newmtl photo\nKd 1 1 1\nmap_Kd surface.jpg\n")
            (root / "surface.obj").write_text("mtllib surface.mtl\nusemtl photo\nv 0 0 0\nv 2 0 0\nv 0 3 0\nvt 0 0\nvt 1 0\nvt 0 1\nf 1/1 2/2 3/3\n")
            source_bytes = (root / "surface.obj").read_bytes()
            report = prepare(root / "surface.obj", root / "surface.jpg", root / "prepared")
            data = (root / "prepared/model.glb").read_bytes()
            json_size = struct.unpack_from("<I", data, 12)[0]
            tree = json.loads(data[20:20 + json_size])
            binary_start = 20 + json_size + 8
            view = tree["bufferViews"][tree["images"][0]["bufferView"]]
            start = binary_start + view.get("byteOffset", 0)
            self.assertEqual(data[start:start + len(original)], original)
            self.assertEqual(report["texture_sha256"], hashlib.sha256(original).hexdigest())
            self.assertFalse(report["simplified"])
            self.assertFalse(report["texture_recompressed"])
            self.assertEqual(report["triangles"], 1)
            self.assertIn("KHR_materials_unlit", tree["materials"][0]["extensions"])
            primitive = tree["meshes"][0]["primitives"][0]
            self.assertIn("TEXCOORD_0", primitive["attributes"])
            recovered = trimesh.load_scene(root / "prepared/model.glb")
            np.testing.assert_allclose(recovered.bounds, [[0, 0, 0], [2, 3, 0]])
            self.assertEqual(sum(len(mesh.faces) for mesh in recovered.geometry.values()), 1)
            self.assertEqual((root / "surface.obj").read_bytes(), source_bytes)
            self.assertEqual((root / "surface.jpg").read_bytes(), original)

    def test_original_directory_cannot_be_used_as_output(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with self.assertRaisesRegex(ValueError, "separate output"):
                prepare(root / "surface.obj", root / "surface.jpg", root)

    def test_uv_seams_keep_distinct_texture_coordinates_at_the_same_position(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            Image.new("RGB", (8, 8), (170, 85, 42)).save(root / "surface.jpg")
            (root / "surface.mtl").write_text("newmtl photo\nKd 1 1 1\nmap_Kd surface.jpg\n")
            (root / "surface.obj").write_text(
                "mtllib surface.mtl\nusemtl photo\n"
                "v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\n"
                "vt 0 0\nvt 0.4 0\nvt 0.4 0.4\nvt 0.6 0.6\nvt 1 1\nvt 0.6 1\n"
                "f 1/1 2/2 3/3\nf 1/4 3/5 4/6\n")
            report = prepare(root / "surface.obj", root / "surface.jpg", root / "prepared")
            self.assertEqual(report["triangles"], 2)
            self.assertEqual(report["vertices"], 6)
            recovered = trimesh.load_scene(root / "prepared/model.glb", process=False)
            mesh = next(iter(recovered.geometry.values()))
            actual = np.concatenate([mesh.vertices, mesh.visual.uv], axis=1)
            expected = [[0, 0, 0, 0, 0], [1, 0, 0, .4, 0], [1, 1, 0, .4, .4],
                        [0, 0, 0, .6, .6], [1, 1, 0, 1, 1], [0, 1, 0, .6, 1]]
            np.testing.assert_allclose(sorted(map(tuple, actual)), sorted(map(tuple, expected)), atol=1e-6)


if __name__ == "__main__":
    unittest.main()
