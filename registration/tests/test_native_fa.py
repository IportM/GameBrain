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
from prepare_native_fa import prepare_fa
from prepare_native_viewer import prepare
from create_native_envelope import create_envelope


class NativeFATests(unittest.TestCase):
    def test_fa_preserves_rgb_and_tractograms_and_exports_real_scalar_values(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            web = root / "web"
            affine = np.diag([-.05, .06, .07, 1])
            colors = np.ones((24, 24, 24, 3), dtype=np.uint8)
            nib.save(nib.Nifti1Image(colors, affine), root / "rgb.nii.gz")
            prepare(root / "rgb.nii.gz", web)
            manifest_before = (web / "manifest.json").read_bytes()
            rgb_before = (web / "native-rgb.json").read_bytes()
            bundle = web / "native-tractograms/1"
            bundle.mkdir(parents=True)
            (bundle / "positions.bin").write_bytes(b"existing fibres")
            values = np.zeros((24, 24, 24), dtype=np.float32)
            values[6:18, 6:18, 6:18] = .7
            nib.save(nib.Nifti1Image(values, affine), root / "fa.nii.gz")
            metadata = prepare_fa(root / "fa.nii.gz", web, web / "native-fa/2")
            actual = np.fromfile(web / metadata["path"], dtype="<f4").reshape(values.shape)
            np.testing.assert_array_equal(actual, values[::-1])
            scalar = nib.load(web / metadata["reference_path"])
            np.testing.assert_array_equal(np.asarray(scalar.dataobj), actual)
            self.assertEqual(scalar.header.get_xyzt_units()[0], "mm")
            self.assertEqual((web / "manifest.json").read_bytes(), manifest_before)
            self.assertEqual((web / "native-rgb.json").read_bytes(), rgb_before)
            self.assertEqual((bundle / "positions.bin").read_bytes(), b"existing fibres")
            # Emulate the server's atomic manifest publication, not an image import.
            manifest = json.loads(manifest_before)
            manifest["native"]["fa"] = metadata
            (web / "manifest.json").write_text(json.dumps(manifest))
            report = create_envelope(web)
            self.assertTrue(report["display_only"])
            self.assertLess(report["mask_voxels"], values.size)

    def test_mismatched_grid_or_non_scalar_fa_is_rejected_without_publication(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            web = root / "web"
            nib.save(nib.Nifti1Image(np.ones((4, 5, 6, 3), dtype=np.uint8), np.eye(4)), root / "rgb.nii.gz")
            prepare(root / "rgb.nii.gz", web)
            original = (web / "manifest.json").read_bytes()
            affine = np.eye(4)
            affine[0, 3] = 1
            nib.save(nib.Nifti1Image(np.ones((4, 5, 6), dtype=np.float32), affine), root / "bad.nii.gz")
            with self.assertRaisesRegex(ValueError, "same native grid"):
                prepare_fa(root / "bad.nii.gz", web, web / "native-fa/2")
            with self.assertRaisesRegex(ValueError, "scalar 3D"):
                prepare_fa(root / "rgb.nii.gz", web, web / "native-fa/2")
            self.assertEqual((web / "manifest.json").read_bytes(), original)
            self.assertFalse((web / "native-fa/2/manifest.pending.json").exists())


if __name__ == "__main__":
    unittest.main()
