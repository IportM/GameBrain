import contextlib
import io
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from prepare_bradipho_annotations import annotation_sources, prepare_annotations, spatial_representatives


class BraDiPhoAnnotationTests(unittest.TestCase):
    def test_spatial_preview_is_bounded_deterministic_and_keeps_source_point_colours(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            x, z = np.meshgrid(np.linspace(0, 1, 100), np.linspace(0, 1, 100))
            points = np.column_stack([x.ravel() + 10, np.full(x.size, 20.), z.ravel() + 30]).astype(np.float32)
            colors = np.column_stack([(x.ravel() * 255).astype(np.uint8), (z.ravel() * 255).astype(np.uint8), np.full(x.size, 120), np.full(x.size, 255)]).astype(np.uint8)
            first = spatial_representatives(points, 60)
            np.testing.assert_array_equal(first, spatial_representatives(points, 60))
            self.assertLessEqual(len(first), 60)
            self.assertEqual(len(np.unique(first)), len(first))
            self.assertGreater(np.ptp(points[first, 0]), .8)
            self.assertGreater(np.ptp(points[first, 2]), .8)
            originals = {}
            for label in ("AG", "MFG"):
                path = root / f"spc-01_hem-R_epo-01_manual_gyral_annotation_{label}.ply"
                path.write_bytes(trimesh.points.PointCloud(points, colors=colors).export(file_type="ply")); originals[path] = path.read_bytes()
            prepare_annotations(root, ["manual_gyral"], point_budget=120)
            output = root / "prepared/spc-01/annotations/manual_gyral/01"
            report = json.loads((output / "manifest.json").read_text())
            self.assertEqual(report["preparation_version"], 4)
            self.assertEqual(report["sampling"]["source_points"], 20_000)
            self.assertLessEqual(report["sampling"]["display_points"], 120)
            self.assertTrue(all(0 < region["points"] <= 60 and region["source_points"] == 10_000 for region in report["regions"]))
            source = {tuple(point): color for point, color in zip(points, colors)}
            restored = trimesh.load_scene(output / "model.glb", process=False)
            for geometry in restored.geometry.values():
                for point, color in zip(geometry.vertices.astype(np.float32), geometry.colors):
                    np.testing.assert_array_equal(color, source[tuple(point)])
            with patch("prepare_bradipho_annotations.export_glb", side_effect=AssertionError("Should reuse the same preview")):
                prepare_annotations(root, ["manual_gyral"], point_budget=120)
            prepare_annotations(root, ["manual_gyral"], point_budget=1000)
            revised = json.loads((output / "manifest.json").read_text())
            self.assertEqual(revised["sampling"]["point_budget"], 1000)
            self.assertGreater(revised["sampling"]["display_points"], report["sampling"]["display_points"])
            for path, value in originals.items():
                self.assertEqual(path.read_bytes(), value)

    def test_coincident_and_small_point_sets_remain_valid(self):
        np.testing.assert_array_equal(spatial_representatives(np.ones((100, 3)), 5), [0])
        np.testing.assert_array_equal(spatial_representatives(np.ones((3, 3)), 5), [0, 1, 2])
        with self.assertRaises(ValueError):
            spatial_representatives(np.ones((3, 3)), 0)

    def test_points_and_surfaces_keep_source_coordinates_colours_and_labels(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            points = np.array([[10., 20., 30.], [11., 20., 30.], [10., 21., 30.]])
            colors = np.array([[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255]], dtype=np.uint8)
            cloud = trimesh.points.PointCloud(points, colors=colors)
            surface = trimesh.Trimesh(vertices=points + [0, 0, 1], faces=[[0, 1, 2]], vertex_colors=colors, process=False)
            originals = {}
            for epoch, label, geometry in [("01", "AG", cloud), ("01", "MFG", surface), ("02", "MFG", cloud)]:
                path = root / f"spc-01_hem-R_epo-{epoch}_manual_gyral_annotation_{label}.ply"
                path.write_bytes(geometry.export(file_type="ply")); originals[path] = path.read_bytes()
            prepare_annotations(root, ["manual_gyral"])
            output = root / "prepared/spc-01/annotations/manual_gyral"
            first = json.loads((output / "01/manifest.json").read_text())
            second = json.loads((output / "02/manifest.json").read_text())
            self.assertEqual(first["region_ids"], second["region_ids"])
            self.assertEqual(first["coordinates"], "source-unchanged")
            self.assertEqual([entry["source_label"] for entry in first["regions"]], ["AG", "MFG"])
            self.assertEqual(first["regions"][0]["triangles"], 0)
            self.assertEqual(first["regions"][1]["triangles"], 1)
            model = (output / "01/model.glb").read_bytes()
            length = struct.unpack_from("<I", model, 12)[0]
            tree = json.loads(model[20:20 + length])
            self.assertEqual(sorted(mesh["primitives"][0].get("mode", 4) for mesh in tree["meshes"]), [0, 4])
            restored = trimesh.load_scene(output / "01/model.glb", process=False)
            np.testing.assert_allclose(restored.bounds, [[10, 20, 30], [11, 21, 31]])
            for geometry in restored.geometry.values():
                values = geometry.colors if isinstance(geometry, trimesh.points.PointCloud) else geometry.visual.vertex_colors
                np.testing.assert_array_equal(values[:, :3], colors[:, :3])
            with patch("prepare_bradipho_annotations.export_glb", side_effect=AssertionError("Should reuse prepared layers")):
                prepare_annotations(root, ["manual_gyral"])
            for path, value in originals.items():
                self.assertEqual(path.read_bytes(), value)

    def test_missing_and_duplicate_source_labels_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            with self.assertRaisesRegex(ValueError, "No extracted"):
                annotation_sources(root)
            cloud = trimesh.points.PointCloud([[1, 2, 3], [2, 2, 3]], colors=[[255, 0, 0, 255]] * 2)
            name = "spc-01_hem-R_epo-01_atlas_brodmann_annotation_2001.ply"
            (root / name).write_bytes(cloud.export(file_type="ply"))
            duplicate = root / "duplicate"; duplicate.mkdir()
            (duplicate / name).write_bytes((root / name).read_bytes())
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                annotation_sources(root)


if __name__ == "__main__":
    unittest.main()
