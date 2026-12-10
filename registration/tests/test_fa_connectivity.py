import json
from pathlib import Path
import sys
import tempfile
import unittest

import nibabel as nib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from export_fa_connectivity import export_fa_connectivity


class FAConnectivityTests(unittest.TestCase):
    def test_canonical_export_preserves_the_physical_injection_voxel_and_native_grid(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            registration = root / "subject/registration"
            output = registration / "native-connectivity/42"
            output.mkdir(parents=True)
            (root / "subject/web").mkdir()
            shape = (3, 4, 2)
            affine = np.array([[0, -.2, 0, 1.2], [.3, 0, 0, -.5], [0, 0, .4, 2], [0, 0, 0, 1]])
            values = np.zeros(shape, np.float32)
            values[1, 2, 1] = .5
            canonical = nib.as_closest_canonical(nib.Nifti1Image(values, affine))
            grid = {"shape": list(canonical.shape), "affine_mm": canonical.affine.tolist(), "spacing_mm": [float(value) for value in canonical.header.get_zooms()]}
            (root / "subject/web/manifest.json").write_text(json.dumps({"native": grid}))
            for name in ("projection_density", "injection_density", "data_mask"):
                nib.save(nib.Nifti1Image(np.ones(shape, np.float32) if name == "data_mask" else values, affine), output / f"{name}_in_native_space.nii.gz")
            labels_path = registration / "allen_labels_in_input_space.nii.gz"
            nib.save(nib.Nifti1Image(np.ones(shape, np.float32), affine), labels_path)
            original = labels_path.read_bytes()
            manifest = export_fa_connectivity(registration, output, {"experiment_id": 42, "resolution_um": 25})
            self.assertEqual(manifest["voxel_layout"], "ras-native-v1")
            self.assertEqual(manifest["volume_shape"], list(canonical.shape))
            np.testing.assert_allclose(manifest["volume_affine_mm"], canonical.affine)
            voxel = np.argwhere(np.asarray(canonical.dataobj) > 0)[0]
            nx, ny, nz = canonical.shape
            signal = np.fromfile(output / "web/volumes/injection.bin", dtype=np.uint8)
            self.assertGreater(signal[voxel[0] + nx * (voxel[1] + ny * voxel[2])], 0)
            self.assertEqual(np.count_nonzero(signal), 1)
            self.assertEqual(labels_path.read_bytes(), original)
            grid["affine_mm"][0][3] += 1
            (root / "subject/web/manifest.json").write_text(json.dumps({"native": grid}))
            with self.assertRaisesRegex(ValueError, "does not match"):
                export_fa_connectivity(registration, output, {"experiment_id": 42, "resolution_um": 25})


if __name__ == "__main__":
    unittest.main()
