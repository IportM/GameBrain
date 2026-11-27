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
from prepare_native_tractogram import prepare_tractogram


class NativeTractogramTests(unittest.TestCase):
    def test_rgb_reference_accepts_trackvis_spatial_dimensions_not_the_channel_axis(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            affine = np.diag([.05, .06, .07, 1])
            shape = (12, 16, 10)
            nib.save(nib.Nifti1Image(np.ones((*shape, 3), dtype=np.uint8), affine), root / "rgb.nii.gz")
            prepare(root / "rgb.nii.gz", root / "web")
            header = nib.streamlines.TrkFile.create_empty_header()
            header["dimensions"] = shape
            header["voxel_sizes"] = nib.affines.voxel_sizes(affine)
            header["voxel_to_rasmm"] = affine
            points = nib.affines.apply_affine(affine, [[2, 3, 4], [3, 4, 5]])
            tract = nib.streamlines.Tractogram([points], affine_to_rasmm=np.eye(4))
            nib.streamlines.TrkFile(tract, header=header).save(root / "bundle.trk")
            output = root / "web/native-tractograms/1"
            result = prepare_tractogram(root / "bundle.trk", root / "web", output)
            self.assertEqual(result["streamline_count"], 1)
            actual = np.fromfile(output / "positions.bin", dtype="<f4").reshape(-1, 3)
            center = nib.affines.apply_affine(affine, (np.array(shape) - 1) / 2)
            np.testing.assert_allclose(actual, points - center, atol=1e-6)

    def test_trackvis_coordinates_and_independent_trajectories_are_preserved(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            root = Path(directory)
            affine = np.array([[.05, -.007, 0, -3], [.007, .05, 0, -4], [0, 0, .052, -8], [0, 0, 0, 1]])
            shape = (12, 16, 10)
            image = nib.Nifti1Image(np.ones(shape, dtype=np.float32), affine)
            nib.save(image, root / "fa.nii.gz")
            prepare(root / "fa.nii.gz", root / "web")
            trajectories = [
                nib.affines.apply_affine(affine, [[2, 3, 4], [3, 4, 5], [4, 5, 6]]),
                nib.affines.apply_affine(affine, [[7, 8, 4], [8, 9, 5]]),
            ]
            header = nib.streamlines.TrkFile.create_empty_header()
            header["dimensions"] = shape
            header["voxel_sizes"] = nib.affines.voxel_sizes(affine)
            header["voxel_to_rasmm"] = affine
            tract = nib.streamlines.Tractogram(trajectories, affine_to_rasmm=np.eye(4))
            source = root / "bundle.trk"
            nib.streamlines.TrkFile(tract, header=header).save(source)
            output = root / "web/native-tractograms/1"
            result = prepare_tractogram(source, root / "web", output)
            actual = np.fromfile(output / "positions.bin", dtype="<f4").reshape(-1, 3)
            center = nib.affines.apply_affine(affine, (np.array(shape) - 1) / 2)
            np.testing.assert_allclose(actual, np.concatenate(trajectories) - center, atol=1e-6)
            np.testing.assert_array_equal(np.fromfile(output / "offsets.bin", dtype="<u4"), [0, 3, 5])
            self.assertEqual(result["segment_count"], 3)
            self.assertEqual(result["streamline_count"], 2)
            self.assertTrue((output / "manifest.pending.json").exists())
            self.assertFalse((output / "manifest.json").exists())
            shifted = dict(header)
            shifted["voxel_to_rasmm"] = affine.copy()
            shifted["voxel_to_rasmm"][0, 3] += 1
            nib.streamlines.TrkFile(nib.streamlines.Tractogram(trajectories, affine_to_rasmm=np.eye(4)), header=shifted).save(root / "wrong.trk")
            with self.assertRaisesRegex(ValueError, "reference transform"):
                prepare_tractogram(root / "wrong.trk", root / "web", root / "web/native-tractograms/2")


if __name__ == "__main__":
    unittest.main()
