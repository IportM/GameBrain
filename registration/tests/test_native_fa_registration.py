import sys
import tempfile
import unittest
from pathlib import Path

import nibabel as nib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from native_fa_registration import export_native_inspection, prepare_fa_reference, register_fa


class FakeImage:
    def numpy(self):
        return np.ones((6, 6, 6), dtype=np.float32)


class FakeAnts:
    def __init__(self):
        self.calls = []

    def registration(self, **kwargs):
        self.calls.append(kwargs)
        if kwargs["type_of_transform"] == "SyNOnly":
            return {"fwdtransforms": "forward.h5", "invtransforms": "inverse.h5"}
        return {"fwdtransforms": ["affine.mat"], "invtransforms": ["affine.mat"]}

    def apply_transforms(self, **kwargs):
        self.applied = kwargs
        return "affine-image"


class NativeFARegistrationTests(unittest.TestCase):
    def test_explicit_metrics_and_complete_inverse(self):
        ants = FakeAnts()
        result, affine = register_fa(ants, FakeImage(), FakeImage(), Path("unused"), False)
        self.assertEqual([call["type_of_transform"] for call in ants.calls], ["Rigid", "Affine", "SyNOnly"])
        self.assertEqual(ants.calls[-1]["syn_metric"], "mattes")
        self.assertTrue(ants.calls[-1]["write_composite_transform"])
        self.assertEqual(result["invtransforms"], ["inverse.h5"])
        self.assertEqual(ants.applied["whichtoinvert"], [True])
        self.assertEqual(affine, "affine-image")

    def test_units_are_converted_without_changing_voxels(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            values = np.arange(120, dtype=np.float32).reshape(4, 5, 6)
            image = nib.Nifti1Image(values, np.diag([50., 50., 50., 1.]))
            image.header.set_xyzt_units("micron")
            nib.save(image, root / "input.nii.gz")
            prepare_fa_reference(root / "input.nii.gz", root / "reference.nii.gz")
            reference = nib.load(root / "reference.nii.gz")
            np.testing.assert_array_equal(reference.get_fdata(), values)
            np.testing.assert_allclose(reference.affine, np.diag([.05, .05, .05, 1.]))
            self.assertEqual(reference.header.get_xyzt_units()[0], "mm")

    def test_inspection_uses_native_canonical_grid_and_preserves_ids(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            affine = np.diag([-.05, .05, .05, 1.])
            values = np.arange(120, dtype=np.float32).reshape(4, 5, 6)
            for name in ("reference", "allen_template_in_input_space", "allen_affine_in_input_space"):
                nib.save(nib.Nifti1Image(values, affine), root / (name + ".nii.gz"))
            labels = np.full(values.shape, 312782560, dtype=np.uint32)
            nib.save(nib.Nifti1Image(labels, affine), root / "allen_labels_in_input_space.nii.gz")
            export_native_inspection(root, root / "reference.nii.gz")
            result = np.fromfile(root / "native-web/native-labels.bin", dtype="<u4")
            self.assertTrue(np.all(result == 312782560))
            result = np.fromfile(root / "native-web/native-template.bin", dtype="<f4")
            self.assertEqual(result.size, values.size)
            self.assertTrue(np.all((result >= 0) & (result <= 1)))
            nib.save(nib.Nifti1Image(values, np.eye(4)), root / "allen_affine_in_input_space.nii.gz")
            with self.assertRaisesRegex(ValueError, "native reference grid"):
                export_native_inspection(root, root / "reference.nii.gz")


if __name__ == "__main__":
    unittest.main()
