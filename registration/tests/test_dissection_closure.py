import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
available = all(importlib.util.find_spec(name) for name in ("shapely", "mapbox_earcut"))
if available:
    from prepare_dissection_closure import cap_surface, ordered_contour, prepare


def candidate(points, identifier=1, closed=True):
    points = np.asarray(points, dtype=float)
    edges = np.stack([points, np.roll(points, -1, axis=0)], axis=1)
    if not closed:
        edges = edges[:-1]
    return {"id": identifier, "positions": edges.reshape(-1).tolist()}


@unittest.skipUnless(available, "Install requirements-dissection.txt for closure tests")
class ClosureTests(unittest.TestCase):
    def test_concave_outline_keeps_every_rim_vertex_and_does_not_fill_its_notch(self):
        points = np.array([[10, 20, 30], [12, 20, 30], [12, 21, 30], [11, 21, 30], [11, 22, 30], [10, 22, 30]])
        surface = cap_surface(candidate(points))
        vertices = np.array(surface["positions"]).reshape(-1, 3)
        faces = np.array(surface["indices"]).reshape(-1, 3)
        self.assertEqual(set(map(tuple, vertices)), set(map(tuple, points)))
        triangles = vertices[faces]
        area = np.linalg.norm(np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0]), axis=1).sum() / 2
        self.assertAlmostEqual(area, 3)
        self.assertEqual(surface["bridged_gap_source_units"], 0)

    def test_only_a_small_endpoint_gap_is_accepted(self):
        points = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0.0001, 0.0001, 0]]
        ordered, gap = ordered_contour(candidate(points, closed=False)["positions"])
        self.assertEqual(len(ordered), 5)
        self.assertAlmostEqual(gap, np.sqrt(2) * 0.0001)
        with self.assertRaisesRegex(ValueError, "gap is too large"):
            ordered_contour(candidate(points[:4], closed=False)["positions"])

    def test_branched_and_crossed_contours_are_refused(self):
        branched = candidate([[0, 0, 0], [1, 0, 0], [0, 1, 0]])["positions"]
        branched += candidate([[0, 0, 0], [-1, 0, 0], [0, -1, 0]])["positions"]
        with self.assertRaisesRegex(ValueError, "branched"):
            ordered_contour(branched)
        with self.assertRaisesRegex(ValueError, "projected safely"):
            cap_surface(candidate([[0, 0, 0], [1, 1, 0], [0, 1, 0], [1, 0, 0]]))

    def test_only_approved_caps_are_written_and_original_files_are_unchanged(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            folder = Path(directory) / "prepared/pilot"
            folder.mkdir(parents=True)
            (folder / "model.glb").write_bytes(b"full model")
            manifest = {"bytes": 10, "texture_sha256": "photo"}
            (folder / "manifest.json").write_text(json.dumps(manifest))
            report = {"version": 1, "filled": False, "stage": "01", "model_bytes": 10, "texture_sha256": "photo",
                "candidates": [candidate([[0, 0, 0], [1, 0, 0], [0, 1, 0]], 1), candidate([[2, 0, 0], [3, 0, 0], [2, 1, 0]], 2)]}
            (folder / "boundary.json").write_text(json.dumps(report))
            originals = {path.name: path.read_bytes() for path in folder.iterdir()}
            result = prepare(Path(directory), "01", [1, 2])
            self.assertTrue(result["display_only"])
            self.assertEqual([surface["candidate_id"] for surface in result["surfaces"]], [1, 2])
            for name, data in originals.items():
                self.assertEqual((folder / name).read_bytes(), data)
            previous = (folder / "closure.json").read_bytes()
            with self.assertRaisesRegex(ValueError, "Unknown"):
                prepare(Path(directory), "01", [3])
            self.assertEqual((folder / "closure.json").read_bytes(), previous)


if __name__ == "__main__":
    unittest.main()
