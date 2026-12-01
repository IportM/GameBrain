import sys
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from inspect_dissection_boundary import boundary_candidates, inspect


class BoundaryTests(unittest.TestCase):
    def test_inspection_writes_only_a_separate_report(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            folder = root / "prepared/pilot"
            folder.mkdir(parents=True)
            box = trimesh.creation.box()
            box.update_faces(box.face_normals[:, 2] < 0.9)
            original = trimesh.Scene(box).export(file_type="glb")
            (folder / "model.glb").write_bytes(original)
            manifest = json.dumps({"stage": "01", "bytes": len(original), "texture_sha256": "photo"})
            (folder / "manifest.json").write_text(manifest)
            inspect(root, "01")
            report = json.loads((folder / "boundary.json").read_text())
            self.assertFalse(report["filled"])
            self.assertEqual(report["stage"], "01")
            self.assertTrue(report["candidates"][0]["closed_loop"])
            self.assertEqual((folder / "model.glb").read_bytes(), original)
            self.assertEqual((folder / "manifest.json").read_text(), manifest)

    def test_uv_splits_are_not_openings(self):
        box = trimesh.creation.box()
        vertices = box.vertices[box.faces].reshape(-1, 3)
        faces = np.arange(len(vertices)).reshape(-1, 3)
        report = boundary_candidates(vertices, faces)
        self.assertEqual(report["boundary_edges"], 0)
        self.assertEqual(report["candidates"], [])

    def test_open_box_has_one_closed_contour_in_original_coordinates(self):
        box = trimesh.creation.box()
        faces = box.faces[box.face_normals[:, 2] < 0.9]
        vertices = box.vertices + [10, 20, 30]
        before = vertices.copy()
        report = boundary_candidates(vertices, faces)
        self.assertEqual(report["boundary_edges"], 4)
        candidate = report["candidates"][0]
        self.assertTrue(candidate["closed_loop"])
        self.assertAlmostEqual(candidate["perimeter_source_units"], 4)
        self.assertAlmostEqual(candidate["plane_rms_source_units"], 0)
        np.testing.assert_allclose(np.array(candidate["positions"]).reshape(-1, 3)[:, 2], 30.5)
        np.testing.assert_array_equal(before, vertices)

    def test_real_gaps_are_not_welded_by_rounding(self):
        vertices = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0],
                             [0, 0, 1e-7], [1, 0, 1e-7], [0, 1, 1e-7]])
        report = boundary_candidates(vertices, [[0, 1, 2], [3, 4, 5]])
        self.assertEqual(report["components"], 2)

    def test_branched_boundary_is_not_a_closed_loop(self):
        report = boundary_candidates([[0, 0, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]],
                                     [[0, 1, 2], [0, 3, 4]])
        self.assertFalse(report["candidates"][0]["closed_loop"])


if __name__ == "__main__":
    unittest.main()
