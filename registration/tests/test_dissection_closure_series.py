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
available = all(importlib.util.find_spec(name) for name in ("shapely", "mapbox_earcut"))
if available:
    from prepare_dissection_closure import prepare
    from prepare_dissection_closure_series import match_candidates, prepare_series


def candidate(identifier, offset=0):
    points = np.array([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], dtype=float) + [offset, 0, 0]
    return {"id": identifier, "positions": np.stack([points, np.roll(points, -1, axis=0)], axis=1).reshape(-1).tolist()}


@unittest.skipUnless(available, "Install requirements-dissection.txt for closure series tests")
class ClosureSeriesTests(unittest.TestCase):
    def test_contours_are_matched_by_geometry_not_candidate_number(self):
        reference = {"candidate_id": 1, "positions": candidate(1)["positions"]}
        matches = match_candidates([reference], [candidate(1, 10), candidate(7, 0.001)])
        self.assertEqual(matches[0]["candidate_id"], 7)

    def test_distant_and_ambiguous_openings_are_not_closed(self):
        reference = {"candidate_id": 1, "positions": candidate(1)["positions"]}
        self.assertIsNone(match_candidates([reference], [candidate(1, 10)])[0]["candidate_id"])
        self.assertIsNone(match_candidates([reference], [candidate(1), candidate(2)])[0]["candidate_id"])

    def test_a_merged_target_cannot_be_assigned_to_two_reference_holes(self):
        references = [{"candidate_id": index, "positions": candidate(index)["positions"]} for index in (1, 2)]
        self.assertTrue(all(match["candidate_id"] is None for match in match_candidates(references, [candidate(7)])))

    def test_batch_preserves_reference_and_uses_existing_reports_without_reanalysing_models(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            for stage, identifier, offset in [("01", 1, 0), ("02", 7, 0.001), ("03", 1, 10)]:
                folder = root / "prepared" / ("pilot" if stage == "01" else f"stages/{stage}")
                folder.mkdir(parents=True)
                (folder / "model.glb").write_bytes(b"full model")
                (folder / "manifest.json").write_text(json.dumps({"stage": stage, "bytes": 10, "texture_sha256": "photo"}))
                report = {"version": 1, "filled": False, "stage": stage, "model_bytes": 10, "texture_sha256": "photo",
                          "candidates": [candidate(identifier, offset)]}
                (folder / "boundary.json").write_text(json.dumps(report))
            prepare(root, "01", [1])
            approved = (root / "prepared/pilot/closure.json").read_bytes()
            with patch("prepare_dissection_closure_series.subprocess.run") as process:
                summary = prepare_series(root)
                process.assert_not_called()
            self.assertEqual([item["status"] for item in summary["stages"]], ["existing", "prepared", "review"])
            self.assertEqual((root / "prepared/pilot/closure.json").read_bytes(), approved)
            cap = json.loads((root / "prepared/stages/02/closure.json").read_text())
            self.assertEqual(cap["surfaces"][0]["candidate_id"], 7)
            self.assertFalse((root / "prepared/stages/03/closure.json").exists())
            self.assertTrue((root / "prepared/closure-series-report.json").exists())
            with patch("prepare_dissection_closure_series.subprocess.run"):
                repeated = prepare_series(root)
            self.assertEqual(repeated["stages"][1]["status"], "existing")


if __name__ == "__main__":
    unittest.main()
