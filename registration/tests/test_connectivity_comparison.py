from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from compare_connectivity_hemispheres import aggregate_grid


class ConnectivityComparisonTests(unittest.TestCase):
    def test_halves_mask_background_and_ancestor_rollup(self):
        labels = np.array([[[1, 2, 1, 0]]])
        signal = np.array([[[2., 99., 5., 100.]]])
        valid = np.array([[[True, False, True, True]]])
        structures = [
            {"id": 1, "structure_id_path": [997, 1]},
            {"id": 2, "structure_id_path": [997, 2]},
        ]
        values = aggregate_grid(labels, signal, valid, structures, .125)
        self.assertEqual(values[(1, "low_ml")], .25)
        self.assertEqual(values[(1, "high_ml")], .625)
        self.assertEqual(values[(997, "low_ml")], .25)
        self.assertEqual(values[(997, "high_ml")], .625)

    def test_rejects_mismatched_geometry(self):
        with self.assertRaises(ValueError):
            aggregate_grid(np.ones((1, 1, 2)), np.ones((2, 1, 2)), np.ones((1, 1, 2)), [], 1)

    def test_rejects_unknown_labels(self):
        with self.assertRaisesRegex(ValueError, "Unknown annotation"):
            aggregate_grid(np.ones((1, 1, 2)), np.ones((1, 1, 2)), np.ones((1, 1, 2)), [], 1)


if __name__ == "__main__":
    unittest.main()
