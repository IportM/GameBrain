import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

import nibabel as nib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from prepare_native_viewer import prepare
from create_native_envelope import create_envelope, signal_mask


class NativeViewerTests(unittest.TestCase):
    def test_signal_envelope_removes_isolated_noise_and_fills_internal_holes(self):
        values = np.zeros((24, 24, 24), dtype=np.float32)
        values[6:18, 6:18, 6:18] = .4
        values[10:14, 10:14, 10:14] = 0
        values[1, 1, 1] = .8
        values[2, 2, 2] = np.nan
        original = values.copy()
        mask, threshold = signal_mask(values)
        self.assertTrue(mask[12, 12, 12])
        self.assertFalse(mask[1, 1, 1])
        self.assertFalse(mask[2, 2, 2])
        self.assertGreater(threshold, 0)
        np.testing.assert_array_equal(values, original)

    def test_envelope_uses_centered_native_affine_without_changing_the_volume(self):
        import trimesh
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            values = np.zeros((24, 24, 24), dtype=np.float32)
            values[6:18, 6:18, 6:18] = .4
            affine = np.array([[.05, -.007, 0, -3], [.007, .05, 0, -4], [0, 0, .052, -8], [0, 0, 0, 1]])
            source = root / "FA.nii.gz"
            nib.save(nib.Nifti1Image(values, affine), source)
            prepare(source, root / "web")
            before = (root / "web/native-volume.bin").read_bytes()
            report = create_envelope(root / "web")
            mesh = trimesh.load(root / "web/signal-envelope.glb", force="mesh")
            np.testing.assert_allclose(mesh.bounds.mean(axis=0), [0, 0, 0], atol=.01)
            self.assertLess(float(np.abs(mesh.bounds).max()), 1)
            self.assertTrue(report["display_only"])
            self.assertEqual((root / "web/native-volume.bin").read_bytes(), before)
            self.assertFalse((root / "extraction").exists())

    def test_oblique_grid_and_scalar_values_are_preserved(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            values = np.arange(120, dtype=np.float32).reshape(4, 5, 6)
            affine = np.array([[.05, -.007, 0, -3], [.007, .05, 0, -4], [0, 0, .052, -8], [0, 0, 0, 1]])
            source = root / "FA.nii.gz"
            nib.save(nib.Nifti1Image(values, affine), source)
            result = prepare(source, root / "web")
            np.testing.assert_allclose(result["native"]["affine_mm"], affine)
            exported = np.fromfile(root / "web/native-volume.bin", dtype="<f4").reshape(4, 5, 6)
            np.testing.assert_array_equal(exported, values)
            self.assertTrue(result["native"]["assumed_mm"])
            self.assertEqual(result["slice_counts"], {"coronal": 5, "sagittal": 4, "axial": 6})
            self.assertFalse((root / "extraction").exists())
            self.assertFalse((root / "web/subject.glb").exists())

    def test_flipped_axes_are_reindexed_without_interpolation(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            values = np.arange(60, dtype=np.float32).reshape(3, 4, 5)
            image = nib.Nifti1Image(values, np.diag([-.1, .2, .3, 1]))
            image.header.set_xyzt_units("mm")
            nib.save(image, root / "FA.nii.gz")
            result = prepare(root / "FA.nii.gz", root / "web")
            actual = np.fromfile(root / "web/native-volume.bin", dtype="<f4").reshape(3, 4, 5)
            np.testing.assert_array_equal(actual, values[::-1])
            np.testing.assert_allclose(result["native"]["affine_mm"], nib.as_closest_canonical(image).affine)
            self.assertFalse(result["native"]["assumed_mm"])

    def test_rgb_can_be_the_reference_without_resampling_or_a_fake_fa(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            source = root / "rgb.nii.gz"
            colors = np.zeros((3, 4, 5, 3), dtype=np.uint8)
            colors[1, 2, 3] = [30, 40, 0]
            affine = np.diag([-.05, .06, .07, 1])
            image = nib.Nifti1Image(colors, affine)
            nib.save(image, source)
            result = prepare(source, root / "web")
            self.assertEqual(result["native"]["image_kind"], "rgb")
            self.assertEqual(result["native"]["source_shape"], [3, 4, 5])
            np.testing.assert_allclose(result["native"]["affine_mm"], nib.as_closest_canonical(image).affine)
            metadata = json.loads((root / "web/native-rgb.json").read_text())
            actual = np.fromfile(root / "web" / metadata["path"], dtype=np.uint8).reshape(colors.shape)
            np.testing.assert_array_equal(actual, colors[::-1])
            signal = np.fromfile(root / "web/native-volume.bin", dtype="<f4").reshape(3, 4, 5)
            self.assertAlmostEqual(float(signal[1, 2, 3]), 50 / 255, places=6)
            self.assertFalse((root / "extraction").exists())

    def test_non_rgb_4d_is_rejected_without_publishing(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "timeseries.nii.gz"
            nib.save(nib.Nifti1Image(np.zeros((3, 4, 5, 4), dtype=np.uint8), np.eye(4)), source)
            with self.assertRaisesRegex(ValueError, "three colour channels"):
                prepare(source, root / "web")
            self.assertFalse((root / "web/manifest.json").exists())

    def test_rgb_reference_can_generate_a_display_only_surface(self):
        from create_native_envelope import create_envelope
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            colors = np.zeros((24, 24, 24, 3), dtype=np.uint8)
            colors[6:18, 6:18, 6:18] = [30, 40, 0]
            nib.save(nib.Nifti1Image(colors, np.diag([.05, .05, .05, 1])), root / "rgb.nii.gz")
            prepare(root / "rgb.nii.gz", root / "web")
            report = create_envelope(root / "web")
            self.assertTrue(report["display_only"])
            self.assertTrue((root / "web/signal-envelope.glb").exists())

    def test_invalid_rgb_values_do_not_publish_a_reference(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for invalid in [np.nan, -1, 256]:
                colors = np.ones((3, 4, 5, 3), dtype=np.float32)
                colors[0, 0, 0, 0] = invalid
                nib.save(nib.Nifti1Image(colors, np.eye(4)), root / "rgb.nii.gz")
                with self.assertRaises(ValueError):
                    prepare(root / "rgb.nii.gz", root / "web")
                self.assertFalse((root / "web/manifest.json").exists())


if __name__ == "__main__":
    unittest.main()
