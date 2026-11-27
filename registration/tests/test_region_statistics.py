import csv
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import nibabel as nib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import compute_region_statistics
import export_region_statistics


class RegionalMeasurementsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.source, self.labels, self.structures = (root / name for name in ("map.nii", "labels.nii", "tree.json"))
        self.structures.write_text(json.dumps([
            {"id": i, "structure_id_path": path, "name": f"Region; {i}", "acronym": str(i)}
            for i, path in ((1, [1]), (2, [1, 2]), (3, [1, 3]), (4, [1, 4]))
        ]))
        self.values = np.array([0, 2, 4, np.nan, np.inf, -np.inf, -2, 100]).reshape(2, 2, 2)
        self.ids = np.array([3, 2, 2, 2, 1, 1, 1, 0], dtype=np.int32).reshape(2, 2, 2)
        self.affine = np.array([[-2., 1, 0, -20], [0, 3, 0, 10], [0, 0, 4, 8], [0, 0, 0, 1]])
        self.save(self.labels, self.ids, self.affine, "mm")
        self.save(self.source, self.values, self.affine, "mm")

    @staticmethod
    def save(path, data, affine, unit):
        image = nib.Nifti1Image(data, affine)
        image.header.set_xyzt_units(unit)
        nib.save(image, path)

    def run_tool(self, tool, args, include_zeros=False):
        argv = ["measure", "--input", str(self.source), "--labels", str(self.labels),
                "--structures", str(self.structures), *args]
        if include_zeros:
            argv.append("--include-zeros")
        buffer = io.StringIO()
        with patch.object(sys, "argv", argv), redirect_stdout(buffer):
            tool.main()
        return buffer.getvalue()

    def readout(self, region=1, include_zeros=False):
        return json.loads(self.run_tool(compute_region_statistics, ["--region-id", str(region)], include_zeros))

    def export(self, include_zeros=False):
        output = self.run_tool(export_region_statistics,
                               ["--region-ids", "1,3,4", "--modality-name", "test;map"], include_zeros)
        return list(csv.DictReader(io.StringIO(output), delimiter=";"))

    def test_panel_and_csv_agree_for_both_policies_including_descendants(self):
        for include, count in ((False, 3), (True, 4)):
            with self.subTest(include=include):
                result = self.readout(include_zeros=include)
                row, zeros, missing = self.export(include)
                self.assertEqual(result["region_voxels"], 7)
                self.assertEqual(result["valid_voxels"], count)
                self.assertEqual(result["excluded_voxels"], 7 - count)
                self.assertAlmostEqual(result["voxel_volume_mm3"], 24)
                self.assertAlmostEqual(result["sampled_volume_mm3"], count * 24)
                self.assertAlmostEqual(result["statistics"]["mean"], 4 / count)
                for key in ("region_voxels", "valid_voxels", "excluded_voxels", "sampled_volume_mm3"):
                    self.assertAlmostEqual(float(row[key]), result[key])
                for key, value in result["statistics"].items():
                    self.assertAlmostEqual(float(row[key]), value)
                self.assertEqual(row["zero_policy"], "included" if include else "excluded")
                self.assertEqual(row["zero_policy"], result["zero_policy"])
                self.assertEqual(zeros["mean"], "0" if include else "n/a")
                self.assertEqual(missing["sampled_volume_mm3"], "0")
                self.assertEqual(missing["mean"], "n/a")

    def test_physical_grid_units_and_singleton_fourth_axis(self):
        for unit, units_per_mm in (("micron", 1000), ("meter", .001)):
            with self.subTest(unit=unit):
                other = self.affine.copy()
                other[:3] *= units_per_mm
                self.save(self.source, self.values[..., None], other, unit)
                self.assertAlmostEqual(self.readout()["voxel_volume_mm3"], 24, places=4)
                self.assertAlmostEqual(float(self.export()[0]["sampled_volume_mm3"]), 72, places=4)

    def test_undeclared_units_do_not_produce_spurious_cubic_millimetres(self):
        self.save(self.source, self.values, self.affine, "unknown")
        with self.assertRaisesRegex(ValueError, "spatial units"):
            self.readout()
        self.save(self.labels, self.ids, self.affine, "unknown")
        self.assertIsNone(self.readout()["sampled_volume_mm3"])
        self.assertAlmostEqual(self.readout()["statistics"]["mean"], 4 / 3)
        self.assertEqual(self.export()[0]["sampled_volume_mm3"], "n/a")

    def test_same_numbers_in_incompatible_units_are_not_the_same_grid(self):
        self.save(self.source, self.values, self.affine, "micron")
        for measure in (self.readout, self.export):
            with self.assertRaisesRegex(ValueError, "same measurement grid"):
                measure()
