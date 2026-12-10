import contextlib
import io
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from import_dissection_mesh import import_bundle, obj_texture, prepare_glb
from preparation_timings import PreparationTimings
from prepare_dissection_mesh import prepare


class DissectionImportTests(unittest.TestCase):
    def obj(self, root):
        Image.new("RGB", (8, 8), (140, 80, 40)).save(root / "photo.png")
        (root / "mesh.mtl").write_text("newmtl photo\nmap_Kd photo.png\n")
        source = root / "mesh.obj"
        source.write_text("mtllib mesh.mtl\nusemtl photo\nv 10 20 30\nv 11 20 30\nv 10 21 30\nvt 0 0\nvt 1 0\nvt 0 1\nf 1/1 2/2 3/3\n")
        return source

    def test_png_obj_keeps_geometry_texture_and_original_files(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = root / "source"
            source.mkdir()
            self.obj(source)
            originals = {path.name: path.read_bytes() for path in source.iterdir()}
            output = root / "prepared"
            with patch("import_dissection_mesh.importlib.util.find_spec", return_value=None):
                import_bundle(source, output, "01")
            loaded = trimesh.load_scene(output / "model.glb", process=False)
            np.testing.assert_allclose(loaded.bounds, [[10, 20, 30], [11, 21, 30]])
            self.assertEqual(sum(len(mesh.faces) for mesh in loaded.geometry.values()), 1)
            self.assertIn(originals["photo.png"], (output / "model.glb").read_bytes())
            self.assertFalse(json.loads((output / "manifest.json").read_text())["texture_recompressed"])
            timings = json.loads((output / "timings.json").read_text())
            self.assertGreaterEqual(timings["elapsed_seconds"], 0)
            names = [entry["name"] for entry in timings["stages"]]
            for name in ("Validate associated files", "Full: compute bounds", "Full: encode GLB (including normals)", "Full: write GLB to disk"):
                self.assertIn(name, names)
            self.assertTrue(any(name in names for name in ("Full: read OBJ (MeshLab)", "Full: read OBJ (trimesh)")))
            self.assertTrue(all(entry["completed"] and entry["seconds"] >= 0 for entry in timings["stages"]))
            prepare(source / "mesh.obj", source / "photo.png", root / "without-timings", "01")
            self.assertEqual((output / "model.glb").read_bytes(), (root / "without-timings/model.glb").read_bytes())
            for name, data in originals.items():
                self.assertEqual((source / name).read_bytes(), data)

    def test_missing_and_external_materials_and_textures_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = self.obj(root)
            (root / "photo.png").unlink()
            with self.assertRaisesRegex(ValueError, "Missing associated file"):
                obj_texture(source)
            (root / "mesh.mtl").write_text("newmtl photo\nmap_Kd /private/outside.png\n")
            with self.assertRaisesRegex(ValueError, "External file"):
                obj_texture(source)
            source.write_text("mtllib ../outside.mtl\n")
            with self.assertRaisesRegex(ValueError, "External file"):
                obj_texture(source)
            source.write_text("mtllib \\\\untrusted-server\\shared\\material.mtl\n")
            with self.assertRaisesRegex(ValueError, "External file"):
                obj_texture(source)

    def test_self_contained_glb_is_copied_byte_for_byte_in_its_original_coordinates(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            mesh = trimesh.creation.box()
            mesh.apply_translation([10, 20, 30])
            data = trimesh.Scene(mesh).export(file_type="glb")
            source = root / "mesh.glb"
            source.write_bytes(data)
            prepare_glb(source, root / "prepared", "02")
            self.assertEqual((root / "prepared/model.glb").read_bytes(), data)
            metadata = json.loads((root / "prepared/manifest.json").read_text())
            np.testing.assert_allclose(metadata["bounds"], mesh.bounds)

    def test_batch_selects_one_mesh_with_shared_sidecars_and_preserves_every_source(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = root / "source"
            source.mkdir()
            obj = self.obj(source)
            (source / "second.obj").write_bytes(obj.read_bytes())
            glb = trimesh.Scene(trimesh.creation.box()).export(file_type="glb")
            (source / "third.glb").write_bytes(glb)
            originals = {path.name: path.read_bytes() for path in source.iterdir()}
            for name, stage in [("mesh.obj", "01"), ("second.obj", "02"), ("third.glb", "03")]:
                import_bundle(source, root / stage, stage, name)
                metadata = json.loads((root / stage / "manifest.json").read_text())
                self.assertEqual(metadata["stage"], stage)
                self.assertEqual(metadata["source_file"], name)
            self.assertEqual((root / "03/model.glb").read_bytes(), glb)
            for name, data in originals.items():
                self.assertEqual((source / name).read_bytes(), data)
            for name in ["../outside.obj", "photo.png", "absent.obj"]:
                with self.assertRaises(ValueError):
                    import_bundle(source, root / "invalid", "04", name)

    @unittest.skipUnless(all(importlib.util.find_spec(name) for name in ("shapely", "mapbox_earcut", "networkx")), "Install dissection dependencies")
    def test_import_generates_separate_cosmetic_caps_without_editing_the_glb(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = root / "source"
            source.mkdir()
            mesh = trimesh.creation.box()
            mesh.update_faces(mesh.face_normals[:, 2] < .9)
            data = trimesh.Scene(mesh).export(file_type="glb")
            (source / "open.glb").write_bytes(data)
            output = root / "prepared"
            import_bundle(source, output, "08", visual_closure=True)
            self.assertEqual((output / "model.glb").read_bytes(), data)
            self.assertEqual((source / "open.glb").read_bytes(), data)
            metadata = json.loads((output / "manifest.json").read_text())
            self.assertEqual(metadata["visual_closure"]["status"], "prepared")
            self.assertEqual(metadata["visual_closure"]["closed"], 1)
            closure = json.loads((output / "closure.json").read_text())
            self.assertTrue(closure["display_only"])
            self.assertEqual(closure["model_bytes"], len(data))
            self.assertEqual(len(closure["surfaces"][0]["indices"]), 6)
            boundary = json.loads((output / "boundary.json").read_text())
            self.assertEqual(boundary["components"], 1)

    def test_optional_closure_failure_keeps_the_imported_model_usable(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = root / "source"
            source.mkdir()
            data = trimesh.Scene(trimesh.creation.box()).export(file_type="glb")
            (source / "mesh.glb").write_bytes(data)
            with patch.dict(sys.modules, {"prepare_dissection_all_closures": None}):
                import_bundle(source, root / "prepared", "02", visual_closure=True)
            self.assertEqual((root / "prepared/model.glb").read_bytes(), data)
            metadata = json.loads((root / "prepared/manifest.json").read_text())
            self.assertEqual(metadata["visual_closure"]["status"], "failed")

    def test_wall_clock_report_keeps_completed_and_failed_stages_without_swallowing_errors(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            clock = iter([0, 1, 3, 4, 7, 9])
            timings = PreparationTimings(clock=lambda: next(clock))
            with timings.measure("successful"):
                pass
            with self.assertRaisesRegex(ValueError, "original failure"):
                with timings.measure("failed"):
                    raise ValueError("original failure")
            report = timings.write(Path(directory))
            self.assertEqual(report["elapsed_seconds"], 9)
            self.assertEqual(report["stages"], [
                {"name": "successful", "seconds": 2, "completed": True},
                {"name": "failed", "seconds": 3, "completed": False},
            ])
            self.assertEqual(json.loads((Path(directory) / "timings.json").read_text()), report)

    def test_bundle_failure_still_keeps_a_partial_timing_report(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = root / "source"
            source.mkdir()
            self.obj(source)
            (source / "photo.png").unlink()
            with self.assertRaisesRegex(ValueError, "Missing associated file"):
                import_bundle(source, root / "prepared", "01")
            report = json.loads((root / "prepared/timings.json").read_text())
            self.assertFalse(report["stages"][0]["completed"])


if __name__ == "__main__":
    unittest.main()
