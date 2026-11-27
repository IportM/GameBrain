import json
import sys
import tempfile
import subprocess
import unittest
from pathlib import Path

import nibabel as nib
import numpy as np
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from prepare_native_hemispheres import allen_hemispheres, prepare
from native_region_worker import export_mesh
from native_slices import display_grid


class Image:
    def __init__(self, values):
        self.values = values
        self.shape = values.shape
        self.origin = (0, 0, 0)
        self.spacing = (.1, .1, .1)
        self.direction = np.eye(3)

    def numpy(self):
        return self.values


class FakeAnts:
    def __init__(self, native):
        self.native = native
        self.calls = []

    def image_read(self, path):
        return Image(np.zeros(nib.load(path).shape, dtype=np.uint8))

    def from_numpy(self, values, **kwargs):
        self.source = values
        return Image(values)

    def apply_transforms(self, **kwargs):
        self.calls.append(kwargs)
        return Image(self.native)


class HemisphereTests(unittest.TestCase):
    def test_verified_atlas_ml_order(self):
        sides = allen_hemispheres((114, 132, 80))
        self.assertTrue(np.all(sides[:57] == 1))
        self.assertTrue(np.all(sides[57:] == 2))

    def test_existing_transforms_are_reused_and_output_is_reindexed_not_split_locally(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            atlas = root / "registration_allen_ccf2017_100um.nii.gz"
            nib.save(nib.Nifti1Image(np.zeros((114, 132, 80), dtype=np.uint8), np.diag([.1, .1, .1, 1.])), atlas)
            affine = np.diag([-.05, .05, .05, 1.])
            shape = (4, 3, 2)
            for name in ("brain", "labels"):
                nib.save(nib.Nifti1Image(np.ones(shape, dtype=np.uint8), affine), root / f"{name}.nii.gz")
            manifest = {"template": str(atlas), "outputs": {"brain": "brain.nii.gz", "labels_in_native": "labels.nii.gz"}, "transforms": {"inverse": ["inverse.h5"]}}
            (root / "registration_manifest.json").write_text(json.dumps(manifest), encoding="utf8")
            # Deliberately asymmetric warped hemispheres: never split the target in half.
            side = np.full(shape, 2, dtype=np.uint8)
            side[0] = 1
            ants = FakeAnts(side)
            prepare(root, ants)
            self.assertEqual(ants.calls[0]["interpolator"], "nearestNeighbor")
            self.assertEqual(ants.calls[0]["whichtoinvert"], [False])
            np.testing.assert_array_equal(np.fromfile(root / "native-web/native-hemispheres.bin", dtype=np.uint8).reshape(shape), side[::-1])
            np.testing.assert_array_equal(np.load(root / "native-web/native-hemispheres.npy"), display_grid(side))
            prepare(root, ants)
            self.assertEqual(len(ants.calls), 1)

    def test_unilateral_meshes_use_the_projected_mask(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            volume = np.zeros((8, 8, 8), dtype=np.uint32)
            volume[1:7, 1:7, 1:7] = 10
            left = np.indices(volume.shape)[0] < 4
            for name, mask in (("left", left), ("right", ~left)):
                path = root / (name + ".glb")
                export_mesh(volume, np.array([.1, .1, .1]), np.array([10]), path, mask)
                mesh = trimesh.load(path, force="mesh")
                if name == "left":
                    self.assertLess(mesh.vertices[:, 0].max(), 25)
                else:
                    self.assertGreater(mesh.vertices[:, 0].min(), -25)

    def test_worker_protocol_keeps_left_right_and_bilateral_meshes_independent(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            volume = np.zeros((8, 8, 8), dtype=np.uint32)
            volume[1:7, 1:7, 1:7] = 315
            nib.save(nib.Nifti1Image(volume, np.diag([.1, .1, .1, 1.])), root / "labels.nii.gz")
            np.save(root / "labels.npy", volume)
            sides = np.where(np.indices(volume.shape)[0] < 4, 1, 2).astype(np.uint8)
            np.save(root / "native-hemispheres.npy", sides)
            (root / "structures.json").write_text(json.dumps([{"id": 315, "structure_id_path": [997, 315]}]), encoding="utf8")
            result = subprocess.run([sys.executable, str(Path(__file__).resolve().parents[1] / "src/native_region_worker.py"),
                "--labels", str(root / "labels.nii.gz"), "--volume-cache", str(root / "labels.npy"),
                "--output-dir", str(root / "detailed-regions"), "--structures", str(root / "structures.json")],
                input="315:left\n315:right\n315\n", text=True, capture_output=True, timeout=20, check=True)
            messages = [json.loads(line) for line in result.stdout.splitlines()]
            self.assertTrue(messages[0]["ready"])
            self.assertEqual([message["hemisphere"] for message in messages[1:]], ["left", "right", ""])
            self.assertTrue(all(message["ok"] for message in messages[1:]))
            self.assertTrue(all((root / "detailed-regions" / name).exists() for name in ("315-left.glb", "315-right.glb", "315.glb")))


if __name__ == "__main__":
    unittest.main()
