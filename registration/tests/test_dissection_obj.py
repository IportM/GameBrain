import contextlib
import importlib.util
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from dissection_obj import load_full_scene, native_layout
from prepare_dissection_mesh import prepare


def corner_values(scene):
    triangles = []
    for mesh in scene.geometry.values():
        corners = np.concatenate([mesh.vertices[mesh.faces], mesh.visual.uv[mesh.faces]], axis=2).astype(np.float32)
        for triangle in corners:
            # A cyclic corner rotation is equivalent; reversing winding is not.
            triangles.append(min(tuple(np.roll(triangle, shift, axis=0).reshape(-1)) for shift in range(3)))
    return sorted(triangles)


class DissectionObjTests(unittest.TestCase):
    def fixture(self, root, faces="f 1/1 2/2 3/3\nf 1/4 3/5 4/6\n", extra=""):
        Image.new("RGB", (8, 8), (140, 80, 40)).save(root / "surface.jpg")
        (root / "surface.mtl").write_text("newmtl photo\nmap_Kd surface.jpg\n")
        source = root / "surface.obj"
        source.write_text("mtllib surface.mtl\nusemtl photo\n"
            "v 10.123456789 20 30\nv 11 20 30\nv 11 21 30\nv 10 21 30\n"
            "vt 0 0\nvt .123456789123 0\nvt .123456789123 .4\nvt .6 .6\nvt 1 1\nvt .6 1\n" + extra + faces)
        return source

    @unittest.skipUnless(importlib.util.find_spec("pymeshlab"), "Optional native reader unavailable")
    def test_native_reader_retains_all_corner_positions_uvs_winding_and_source_coordinates(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = self.fixture(root)
            original = source.read_bytes()
            reference = trimesh.load_scene(source, process=False, maintain_order=False)
            scene, reader = load_full_scene(source, Image.new("RGB", (8, 8), (140, 80, 40)), native_min_bytes=0)
            self.assertEqual(reader, "meshlab")
            self.assertEqual(corner_values(scene), corner_values(reference))
            np.testing.assert_array_equal(scene.bounds.astype(np.float32), reference.bounds.astype(np.float32))
            self.assertEqual(source.read_bytes(), original)

    def test_normals_quads_negative_indices_and_unknown_vertex_fields_keep_the_reference_reader(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            for faces, extra in [("f 1/1/1 2/2/1 3/3/1\n", "vn 0 0 1\n"),
                ("f 1/1 2/2 3/3 4/4\n", ""), ("f -4/-6 -3/-5 -2/-4\n", "")]:
                source = self.fixture(root, faces, extra)
                self.assertIsNone(native_layout(source))
                scene, reader = load_full_scene(source, Image.new("RGB", (8, 8), (140, 80, 40)), native_min_bytes=0)
                self.assertEqual(reader, "trimesh")
                reference = trimesh.load_scene(source, process=False, maintain_order=False)
                self.assertEqual(corner_values(scene), corner_values(reference))
            source = self.fixture(root)
            source.write_text(source.read_text().replace("v 11 20 30", "v 11 20 30 1"))
            self.assertIsNone(native_layout(source))

    @unittest.skipUnless(importlib.util.find_spec("pymeshlab"), "Optional native reader unavailable")
    def test_coincident_disconnected_vertices_are_not_welded(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = self.fixture(root, "f 1/1 2/2 3/3\nf 5/1 6/2 7/3\n", "v 10.123456789 20 30\nv 11 20 30\nv 11 21 30\n")
            scene, reader = load_full_scene(source, Image.new("RGB", (8, 8), (140, 80, 40)), native_min_bytes=0)
            self.assertEqual(reader, "meshlab")
            mesh = next(iter(scene.geometry.values()))
            self.assertEqual(len(mesh.vertices), 6)
            self.assertEqual(len(set(mesh.faces[0]) & set(mesh.faces[1])), 0)

    def test_missing_native_library_falls_back_without_changing_the_reference_loader_options(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = self.fixture(root)
            with patch.dict(sys.modules, pymeshlab=None):
                _, reader = load_full_scene(source, Image.new("RGB", (8, 8), (140, 80, 40)))
            self.assertEqual(reader, "trimesh")

    @unittest.skipUnless(importlib.util.find_spec("pymeshlab"), "Optional native reader unavailable")
    def test_native_full_glb_keeps_texture_bytes_and_float32_corner_data_without_decimation(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = self.fixture(root)
            reference = trimesh.load_scene(source, process=False, maintain_order=False)
            texture = (root / "surface.jpg").read_bytes()
            def native(source, image, timings):
                return load_full_scene(source, image, timings, native_min_bytes=0)
            with patch("prepare_dissection_mesh.load_full_scene", side_effect=native):
                report = prepare(source, root / "surface.jpg", root / "prepared")
            self.assertEqual(report["obj_reader"], "meshlab")
            self.assertFalse(report["simplified"])
            self.assertFalse(report["texture_recompressed"])
            self.assertEqual(report["triangles"], 2)
            self.assertIn(texture, (root / "prepared/model.glb").read_bytes())
            recovered = trimesh.load_scene(root / "prepared/model.glb", process=False)
            reference = trimesh.load_scene(io.BytesIO(reference.export(file_type="glb")), file_type="glb", process=False)
            np.testing.assert_allclose(corner_values(recovered), corner_values(reference), rtol=0, atol=1e-7)

    @unittest.skipUnless(importlib.util.find_spec("pymeshlab"), "Optional native reader unavailable")
    def test_textured_vertices_with_rgb_keep_photographic_display_and_corner_data(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = self.fixture(root)
            source.write_text("\n".join(line + " 0.682353 0.568627 0.415686" if line.startswith("v ") else line for line in source.read_text().splitlines()))
            self.assertEqual(native_layout(source), (4, 2))
            reference = trimesh.load_scene(source, process=False, maintain_order=False)
            scene, reader = load_full_scene(source, Image.new("RGB", (8, 8)), native_min_bytes=0)
            self.assertEqual(reader, "meshlab")
            self.assertEqual(corner_values(scene), corner_values(reference))
            mesh = next(iter(scene.geometry.values()))
            self.assertEqual(mesh.visual.kind, "texture")
            self.assertIn("color", mesh.vertex_attributes)
            self.assertNotIn("color", mesh.visual.vertex_attributes)
            self.assertNotIn("color", next(iter(reference.geometry.values())).visual.vertex_attributes)

    def test_small_meshes_do_not_pay_for_native_layout_scanning(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = self.fixture(root)
            with patch("dissection_obj.native_layout", side_effect=AssertionError("Unexpected scan")):
                _, reader = load_full_scene(source, Image.new("RGB", (8, 8)))
            self.assertEqual(reader, "trimesh")


if __name__ == "__main__":
    unittest.main()
