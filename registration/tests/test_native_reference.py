import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import nibabel as nib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import export_import_web
import prepare_modality_import
import prepare_native_import
from native_reference import matching_reindex, working_reference
from native_slices import display_grid


class NativeReferenceTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / "input.nii.gz"
        self.reference = self.root / "reference-ras.nii.gz"
        # Oblique, anisotropic grid with different values along each axis.
        self.affine = np.array([[.12, 0, -.03, 2], [0, .2, 0, -3], [.012, 0, .3, 5], [0, 0, 0, 1]])
        self.raw = np.arange(60, dtype=np.int16).reshape(3, 4, 5)

    def write_source(self, orientation=None):
        image = nib.Nifti1Image(self.raw, self.affine)
        if orientation is not None:
            image = image.as_reoriented(np.asarray(orientation))
        image.header.set_slope_inter(.25, -8)
        nib.save(image, self.source)

    def test_ras_needs_no_copy(self):
        self.write_source()
        self.assertEqual(working_reference(self.source, self.reference), self.source)
        self.assertFalse(self.reference.exists())

    def test_flips_and_permutations_preserve_world_space_and_voxel_values(self):
        for axes in ([[0, -1], [1, 1], [2, 1]], [[2, -1], [0, 1], [1, -1]]):
            with self.subTest(axes=axes):
                self.write_source(axes)
                original = self.source.read_bytes()
                result = nib.load(working_reference(self.source, self.reference))
                self.assertEqual(self.source.read_bytes(), original)
                np.testing.assert_allclose(result.affine, self.affine, atol=1e-6)
                np.testing.assert_array_equal(result.dataobj.get_unscaled(), self.raw)
                np.testing.assert_array_equal(np.asarray(result.dataobj), self.raw * .25 - 8)
                self.assertEqual(result.get_data_dtype(), np.int16)
                self.assertEqual(result.header["qform_code"], 0)

    def test_qform_only_keeps_its_spatial_reference(self):
        affine = np.diag([-.1, .2, .3, 1])
        image = nib.Nifti1Image(self.raw, affine)
        image.set_qform(affine, 1)
        image.set_sform(None, 0)
        nib.save(image, self.source)
        result = nib.load(working_reference(self.source, self.reference))
        self.assertEqual(nib.aff2axcodes(result.affine), ("R", "A", "S"))
        self.assertEqual(result.get_qform(coded=True)[1], 1)
        self.assertEqual(result.get_sform(coded=True)[1], 0)
        np.testing.assert_allclose(result.affine @ [0, 0, 0, 1], affine @ [2, 0, 0, 1], atol=1e-6)
        np.testing.assert_array_equal(np.asarray(result.dataobj), self.raw[::-1])

    def test_header_without_reliable_axes_rejected_before_extraction(self):
        for conflict in (True, False):
            with self.subTest(conflict=conflict):
                image = nib.Nifti1Image(self.raw, np.eye(4))
                image.set_qform(np.diag([-1, 1, 1, 1]), 1 if conflict else 0)
                image.set_sform(np.eye(4), 1 if conflict else 0)
                nib.save(image, self.source)
                with self.assertRaisesRegex(ValueError, "qform"):
                    working_reference(self.source, self.reference)
                self.assertFalse(self.reference.exists())

    def test_import_uses_same_working_image_for_extraction_and_rendering(self):
        self.write_source([[1, -1], [2, 1], [0, 1]])
        web = self.root / "web"
        with (
            patch.object(sys, "argv", ["import", "--input", str(self.source), "--output", str(web)]),
            patch.object(prepare_native_import, "require_module"),
            patch.object(prepare_native_import, "run_stage") as stages,
        ):
            prepare_native_import.main()
        extraction, render = (call.args[1] for call in stages.call_args_list)
        working = self.root / "extraction" / "reference-ras.nii.gz"
        for cmd in (extraction, render):
            self.assertEqual(Path(cmd[cmd.index("--input") + 1]), working)
        self.assertIn("--reindexed-reference", render)

    def test_same_world_grid_modality_is_not_interpolated(self):
        self.write_source([[2, -1], [0, 1], [1, -1]])
        working_reference(self.source, self.reference)
        mask = self.root / "mask.nii.gz"
        nib.save(nib.Nifti1Image(np.ones(self.raw.shape, np.uint8), self.affine), mask)
        output = self.root / "modality"
        argv = ["modality", "--input", str(self.source), "--reference", str(self.reference),
                "--mask", str(mask), "--output", str(output), "--name", "test", "--source-name", self.source.name]
        with patch.object(sys, "argv", argv):
            prepare_modality_import.main()
        manifest = json.loads((output / "manifest.json").read_text())
        self.assertEqual(manifest["geometry_status"], "compatible")
        self.assertEqual(manifest["alignment_method"], "assumed-reference-aligned")
        self.assertNotIn("session_id", manifest)
        self.assertEqual(manifest["value_range"], [-8, 6.75])
        self.assertTrue(np.fromfile(output / "brain-mask.uint8", np.uint8).all())
        np.testing.assert_array_equal(np.asarray(nib.load(output / "prepared.nii.gz").dataobj), self.raw * .25 - 8)
        expected = display_grid(self.raw * .25 - 8)
        np.testing.assert_array_equal(np.fromfile(output / "volume.float32", "<f4").reshape(expected.shape), expected)
        shifted = self.affine.copy()
        shifted[0, 3] += 1
        self.assertIsNone(matching_reindex(nib.load(self.source), nib.Nifti1Image(self.raw, shifted)))

    def test_mask_on_shifted_grid_is_rejected_even_with_equal_shape(self):
        self.write_source()
        mask = self.root / "mask.nii.gz"
        shifted = self.affine.copy()
        shifted[0, 3] += 1
        nib.save(nib.Nifti1Image(self.raw, shifted), mask)
        web = self.root / "web"
        with patch.object(sys, "argv", ["export", "--input", str(self.source), "--mask", str(mask), "--output", str(web)]):
            with self.assertRaisesRegex(ValueError, "same native 3D grid"):
                export_import_web.main()
        self.assertFalse(web.exists())
