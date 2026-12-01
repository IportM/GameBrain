import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
available = all(importlib.util.find_spec(name) for name in ("shapely", "mapbox_earcut", "networkx"))
if available:
    from prepare_dissection_all_closures import close_candidate, prepare_all


def candidate(identifier, points, closed=True):
    points = np.asarray(points, dtype=float)
    edges = np.stack([points, np.roll(points, -1, axis=0)], axis=1)
    return {"id": identifier, "positions": (edges if closed else edges[:-1]).reshape(-1).tolist()}


@unittest.skipUnless(available, "Install requirements-dissection.txt")
class AllClosureTests(unittest.TestCase):
    def test_zero_area_fragments_do_not_abort_other_closures(self):
        self.assertIsNone(close_candidate(candidate(1, [[0, 0, 0], [1, 0, 0]], closed=False)))
        self.assertIsNotNone(close_candidate(candidate(2, [[0, 0, 0], [1, 0, 0], [0, 1, 0]])))

    def test_touching_loops_are_closed_separately_without_inventing_a_crossing(self):
        a = candidate(1, [[0, 0, 0], [1, 0, 0], [0, 1, 0]])
        a["positions"] += candidate(1, [[0, 0, 0], [-1, 0, 0], [0, -1, 0]])["positions"]
        surface = close_candidate(a)
        self.assertEqual(surface["parts"], 2)
        self.assertEqual(len(surface["indices"]), 6)

    def test_explicit_all_mode_closes_a_simple_open_chain(self):
        surface = close_candidate(candidate(1, [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], closed=False))
        self.assertAlmostEqual(surface["bridged_gap_source_units"], 1)
        self.assertEqual(len(surface["indices"]), 6)

    def test_all_mode_replaces_partial_caps_without_reference_similarity_or_original_edits(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            folder = root / "prepared/stages/08b"
            folder.mkdir(parents=True)
            (folder / "model.glb").write_bytes(b"full model")
            manifest = {"stage": "08b", "bytes": 10, "texture_sha256": "photo"}
            (folder / "manifest.json").write_text(json.dumps(manifest))
            report = {"version": 1, "filled": False, "stage": "08b", "model_bytes": 10, "texture_sha256": "photo", "components": 2,
                "candidates": [candidate(7, [[10, 0, 0], [11, 0, 0], [10, 1, 0]]), candidate(8, [[0, 0, 0], [1, 0, 0]], closed=False)]}
            (folder / "boundary.json").write_text(json.dumps(report))
            originals = {path.name: path.read_bytes() for path in folder.iterdir()}
            with patch("prepare_dissection_all_closures.subprocess.run") as process:
                summary = prepare_all(root)
                process.assert_not_called()
            self.assertEqual(summary["stages"][0]["closed"], [7])
            self.assertEqual(summary["stages"][0]["ignored_no_area"], [8])
            self.assertEqual(summary["stages"][0]["status"], "prepared")
            for name, data in originals.items():
                self.assertEqual((folder / name).read_bytes(), data)
            self.assertTrue((folder / "closure.json").exists())


if __name__ == "__main__":
    unittest.main()
