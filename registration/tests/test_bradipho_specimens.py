import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from bradipho_specimens import specimen_identity
from prepare_bradipho import prepare_collection, surface_sources
from prepare_bradipho_annotations import prepare_annotations, annotation_sources
from prepare_bradipho_tractography import prepare as prepare_tractography, sources
from test_bradipho import fixture


class BraDiPhoSpecimenTests(unittest.TestCase):
    def test_second_specimen_keeps_its_coordinates_hemisphere_and_separate_outputs(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            right, _, _, _ = fixture(root)
            right_bytes = right.read_bytes()
            left = right.with_name(right.name.replace("spc-01_hem-R", "spc-02_hem-L"))
            left.write_bytes(right_bytes)
            left.with_suffix(".jpg").write_bytes(right.with_suffix(".jpg").read_bytes())
            self.assertEqual(surface_sources(root, "02")[0][1][0], left)
            prepare_collection(root, "02")
            report = json.loads((root / "prepared/spc-02/pilot/manifest.json").read_text())
            self.assertEqual(report["specimen"], "bradipho-02")
            self.assertEqual(report["hemisphere"], "left")
            np.testing.assert_allclose(report["bounds"], [[10, 20, 30], [11, 21, 30]])
            self.assertFalse((root / "prepared/spc-01").exists())
            self.assertEqual(right.read_bytes(), right_bytes)

            points = np.array([[10, 20, 30], [11, 20, 30], [10, 21, 30]], dtype=np.float32)
            annotation = root / "spc-02_hem-L_epo-01_atlas_desikan_annotation_1001.ply"
            annotation.write_bytes(trimesh.points.PointCloud(points, colors=np.tile([12, 34, 56, 255], (3, 1))).export(file_type="ply"))
            self.assertIn(("atlas_desikan", "01"), annotation_sources(root, "02"))
            prepare_annotations(root, ["atlas_desikan"], point_budget=100, specimen="02")
            layer = json.loads((root / "prepared/spc-02/annotations/atlas_desikan/01/manifest.json").read_text())
            self.assertEqual(layer["specimen"], "bradipho-02")
            self.assertEqual(layer["hemisphere"], "left")
            self.assertEqual(layer["regions"][0]["source_label"], "1001")

            tract = root / "spc-02_hem-L_HCP842_tractography_AF.ply"
            tract.write_bytes(trimesh.Trimesh(points, [[0, 1, 2]], vertex_colors=np.tile([252, 1, 7, 255], (3, 1)), process=False).export(file_type="ply"))
            self.assertEqual(sources(root, "02")[("HCP842", "AF")], tract)
            prepare_tractography(root, preview_triangles=100, specimen="02")
            bundle = json.loads((root / "prepared/spc-02/tractography/HCP842/AF/manifest.json").read_text())
            self.assertEqual(bundle["specimen"], "bradipho-02")
            self.assertEqual(bundle["hemisphere"], "left")
            np.testing.assert_allclose(bundle["bounds"], [points.min(axis=0), points.max(axis=0)])

    def test_unknown_specimens_cannot_select_an_output_path(self):
        for value in ("03", "../01", "02/../../", None):
            with self.assertRaises(ValueError):
                specimen_identity(value)
