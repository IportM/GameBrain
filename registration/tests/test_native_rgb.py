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
from prepare_native_rgb import prepare_rgb


class NativeRGBTests(unittest.TestCase):
    def test_rgb_channels_and_oblique_coordinates_are_preserved(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            affine = np.array([[.05, -.007, 0, -3], [.007, .05, 0, -4], [0, 0, .052, -8], [0, 0, 0, 1]])
            fa = root / "fa.nii.gz"
            nib.save(nib.Nifti1Image(np.ones((3, 4, 5), dtype=np.float32), affine), fa)
            prepare(fa, root / "web")
            original = (root / "web/native-volume.bin").read_bytes()
            colours = np.zeros((3, 4, 5, 3), dtype=np.uint8)
            colours[1, 2, 3] = [17, 82, 240]
            rgb = root / "rgb.nii.gz"
            nib.save(nib.Nifti1Image(colours, affine), rgb)
            output = root / "web/native-rgb/1"
            result = prepare_rgb(rgb, root / "web", output)
            actual = np.fromfile(output / "volume.bin", dtype=np.uint8).reshape(colours.shape)
            np.testing.assert_array_equal(actual, colours)
            self.assertEqual(result["path"], "native-rgb/1/volume.bin")
            self.assertEqual(original, (root / "web/native-volume.bin").read_bytes())
            # The server, not a still-running subprocess, publishes the attachment.
            self.assertFalse((root / "web/native-rgb.json").exists())

    def test_same_shape_is_not_enough_and_a_previous_attachment_is_untouched(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            web = root / "web"
            web.mkdir()
            reference = {"import_mode": "native", "native": {"shape": [3, 4, 5], "affine_mm": np.eye(4).tolist()}}
            (web / "manifest.json").write_text(json.dumps(reference))
            (web / "native-rgb.json").write_text('{"version":"previous"}')
            affine = np.eye(4)
            affine[0, 3] = 1
            source = root / "rgb.nii.gz"
            nib.save(nib.Nifti1Image(np.zeros((3, 4, 5, 3), dtype=np.uint8), affine), source)
            with self.assertRaisesRegex(ValueError, "same native grid"):
                prepare_rgb(source, web, web / "native-rgb/2")
            self.assertEqual(json.loads((web / "native-rgb.json").read_text())["version"], "previous")
            self.assertFalse((web / "native-rgb/2/manifest.json").exists())

    def test_float_rgb_in_zero_one_is_encoded_without_an_axis_swap(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            web = root / "web"
            web.mkdir()
            (web / "manifest.json").write_text(json.dumps({
                "import_mode": "native", "native": {"shape": [3, 4, 5], "affine_mm": np.eye(4).tolist()},
            }))
            values = np.zeros((3, 4, 5, 3), dtype=np.float32)
            values[1, 2, 3] = [1, .5, 0]
            source = root / "rgb.nii.gz"
            nib.save(nib.Nifti1Image(values, np.eye(4)), source)
            out = web / "native-rgb/3"
            prepare_rgb(source, web, out)
            actual = np.fromfile(out / "volume.bin", dtype=np.uint8).reshape(values.shape)
            np.testing.assert_array_equal(actual[1, 2, 3], [255, 128, 0])


if __name__ == "__main__":
    unittest.main()
