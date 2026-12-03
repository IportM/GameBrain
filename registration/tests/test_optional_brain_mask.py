import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import nibabel as nib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from native_reference import millimetre_reference
from prepare_reference_mask import transfer_mask
from prepare_modality_import import load_scalar


class OptionalMaskTests(unittest.TestCase):
    def test_import_without_mask_needs_no_extraction_and_keeps_source_values(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            values = -np.arange(64, dtype=np.float32).reshape(4, 4, 4)
            image = nib.Nifti1Image(values, np.eye(4))
            image.header.set_xyzt_units("mm")
            source = root / "input.nii.gz"
            nib.save(image, source)
            original = source.read_bytes()
            script = Path(__file__).resolve().parents[1] / "src/prepare_native_import.py"
            output = root / "web"
            subprocess.run([sys.executable, str(script), "--input", str(source), "--output", str(output), "--skip-extraction"], check=True, capture_output=True)
            manifest = json.loads((output / "manifest.json").read_text())
            self.assertFalse(manifest["mask_available"])
            self.assertIsNone(manifest["mesh"])
            self.assertFalse((output / "subject.glb").exists())
            self.assertFalse((root / "extraction/brain_mask.nii.gz").exists())
            self.assertEqual(source.read_bytes(), original)

    def test_aligned_anatomical_mask_is_transferred_with_nearest_neighbour_only(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            reference = nib.Nifti1Image(np.full((4, 4, 4), 1234, dtype=np.float32), np.eye(4))
            reference.header.set_xyzt_units("mm")
            values = np.zeros((8, 8, 8), dtype=np.uint8)
            values[2:6, 2:6, 2:6] = 1
            affine = np.diag([.5, .5, .5, 1])
            mask = nib.Nifti1Image(values, affine)
            anatomy = nib.Nifti1Image(np.full(values.shape, 70, dtype=np.float32), affine)
            for image in [mask, anatomy]:
                image.header.set_xyzt_units("mm")
            actual = transfer_mask(mask, anatomy, reference, root)
            expected = np.zeros(reference.shape, dtype=bool)
            expected[1:3, 1:3, 1:3] = True
            np.testing.assert_array_equal(actual, expected)
            np.testing.assert_array_equal(np.asarray(reference.dataobj), np.full(reference.shape, 1234))
            brain = nib.load(root / "brain_extracted.nii.gz").get_fdata()
            np.testing.assert_array_equal(brain[actual], np.full(actual.sum(), 70))
            self.assertEqual(np.count_nonzero(brain[~actual]), 0)
            moved = nib.Nifti1Image(values, affine + np.array([[0, 0, 0, 100], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]))
            with self.assertRaisesRegex(ValueError, "does not overlap"):
                transfer_mask(moved, anatomy, reference, root / "failed")

    def test_micron_reference_conversion_preserves_scaled_quantitative_values(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            image = nib.Nifti1Image(np.arange(27, dtype=np.int16).reshape(3, 3, 3), np.diag([100, 100, 100, 1]))
            image.header.set_xyzt_units("micron")
            image.header.set_slope_inter(.25, -8)
            source = root / "original.nii.gz"
            nib.save(image, source)
            original = source.read_bytes()
            converted = nib.load(millimetre_reference(source, root / "reference-ras.nii.gz"))
            np.testing.assert_allclose(converted.affine, np.diag([.1, .1, .1, 1]))
            np.testing.assert_array_equal(converted.get_fdata(), nib.load(source).get_fdata())
            self.assertEqual(converted.header.get_xyzt_units()[0], "mm")
            self.assertEqual(source.read_bytes(), original)
            modality = load_scalar(source)
            np.testing.assert_allclose(modality.affine, converted.affine)
            np.testing.assert_array_equal(modality.get_fdata(), converted.get_fdata())
            self.assertEqual(source.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
