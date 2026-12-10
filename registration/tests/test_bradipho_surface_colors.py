import contextlib
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from prepare_bradipho_annotations import prepare_annotations


class BraDiPhoSurfaceColorTests(unittest.TestCase):
    def test_each_face_keeps_the_matched_source_rgba_without_uniform_region_colour(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            vertices = np.array([[0,0,0],[1,0,0],[0,1,0],[2,0,0],[3,0,0],[2,1,0]], dtype=float)
            faces = np.arange(6).reshape(2,3)
            mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
            photo = root / "prepared/spc-01/pilot"; photo.mkdir(parents=True)
            original = mesh.export(file_type="glb"); (photo / "model.glb").write_bytes(original)
            (photo / "manifest.json").write_text(json.dumps({"bytes": len(original), "source_sha256": "a" * 64}))
            points = np.vstack([[100,100,100], vertices[faces[0]].mean(axis=0), vertices[faces[1]].mean(axis=0)])
            colors = np.array([[0,255,0,255],[240,20,40,255],[30,40,220,128]], dtype=np.uint8)
            source = root / "spc-01_hem-R_epo-01_manual_gyral_annotation_AG.ply"
            source.write_bytes(trimesh.points.PointCloud(points, colors=colors).export(file_type="ply")); source_bytes=source.read_bytes()
            prepare_annotations(root, ["manual_gyral"])
            folder = root / "prepared/spc-01/annotations/manual_gyral/01"
            metadata = json.loads((folder / "manifest.json").read_text())
            self.assertEqual(metadata["surface"]["color_method"], "matched-source-point-rgba")
            self.assertEqual(metadata["regions"][0]["color"], "#00ff00")  # Legend sample only, not a paint colour.
            result = next(iter(trimesh.load_scene(folder / "surface.glb", process=False).geometry.values()))
            for triangle, triangle_colors in zip(result.triangles, result.visual.vertex_colors[result.faces]):
                index = next(i for i, face in enumerate(faces) if np.allclose(triangle, vertices[face]))
                np.testing.assert_array_equal(triangle_colors, np.repeat(colors[index + 1][None, :], 3, axis=0))
            self.assertEqual((photo / "model.glb").read_bytes(), original)
            self.assertEqual(source.read_bytes(), source_bytes)

    def test_surface_colours_use_original_faces_and_leave_distant_faces_unassigned(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            vertices = np.array([[0,0,0],[1,0,0],[0,1,0],[2,0,0],[3,0,0],[2,1,0],[6,0,0],[7,0,0],[6,1,0]], dtype=float)
            faces = np.arange(9).reshape(3,3)
            mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
            folder = root / "prepared/spc-01/pilot"; folder.mkdir(parents=True)
            model = mesh.export(file_type="glb"); (folder / "model.glb").write_bytes(model)
            (folder / "manifest.json").write_text(json.dumps({"bytes": len(model), "source_sha256": "a" * 64}))
            originals = {}
            for index, (label, color) in enumerate([("AG", [255,0,0,255]), ("MFG", [0,255,0,255])]):
                point = vertices[faces[index]].mean(axis=0) + [0,0,.0001]
                path = root / f"spc-01_hem-R_epo-01_manual_gyral_annotation_{label}.ply"
                path.write_bytes(trimesh.points.PointCloud([point], colors=[color]).export(file_type="ply")); originals[path] = path.read_bytes()
            prepare_annotations(root, ["manual_gyral"])
            output = root / "prepared/spc-01/annotations/manual_gyral/01"
            metadata = json.loads((output / "manifest.json").read_text())
            self.assertTrue(metadata["surface"]["visual_only"])
            self.assertEqual(metadata["surface"]["mapped_triangles"], 2)
            self.assertEqual(metadata["surface"]["total_triangles"], 3)
            self.assertEqual(metadata["surface_source_sha256"], hashlib.sha256(model).hexdigest())
            overlay = trimesh.load_scene(output / "surface.glb", process=False)
            triangles = np.concatenate([geometry.triangles for geometry in overlay.geometry.values()])
            self.assertEqual(len(triangles), 2)
            for triangle in triangles:
                self.assertTrue(any(np.allclose(triangle, vertices[face]) for face in faces[:2]))
            self.assertEqual((folder / "model.glb").read_bytes(), model)
            for path, data in originals.items():
                self.assertEqual(path.read_bytes(), data)
            with patch("prepare_bradipho_annotations.export_glb", side_effect=AssertionError("Already prepared")):
                prepare_annotations(root, ["manual_gyral"])


if __name__ == "__main__":
    unittest.main()
