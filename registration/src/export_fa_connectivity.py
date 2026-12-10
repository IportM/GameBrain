"""Display exports on the canonical native FA grid, without resampling the subject."""
import json
from pathlib import Path

import nibabel as nib
import numpy as np

from prepare_connectivity_experiment import projection_strength, injection_strength


def export_fa_connectivity(registration: Path, output: Path, source: dict):
    reference = json.loads((registration.parent / "web/manifest.json").read_text(encoding="utf8"))["native"]
    arrays = {}
    affine = None
    for kind in ("projection_density", "injection_density", "data_mask"):
        image = nib.as_closest_canonical(nib.load(output / f"{kind}_in_native_space.nii.gz"))
        if list(image.shape) != reference["shape"] or not np.allclose(image.affine, reference["affine_mm"], atol=1e-5, rtol=1e-5):
            raise ValueError("Mapped connectivity does not match the native FA/RGB grid.")
        affine = image.affine
        arrays[kind] = np.asarray(image.dataobj, dtype=np.float32)
    labels = nib.as_closest_canonical(nib.load(registration / "allen_labels_in_input_space.nii.gz"))
    if labels.shape != tuple(reference["shape"]) or not np.allclose(labels.affine, affine, atol=1e-5, rtol=1e-5):
        raise ValueError("Native Allen labels and connectivity have different geometry.")
    valid = (arrays["data_mask"] > .5) & (np.asarray(labels.dataobj) > 0)
    web = output / "web"
    (web / "volumes").mkdir(parents=True, exist_ok=True)
    for kind, values in (("projection", projection_strength(arrays["projection_density"], valid)),
                         ("injection", injection_strength(arrays["injection_density"], valid))):
        # x-fast texture order, shared by the 3D texture and native slice renderer.
        np.transpose(np.clip(values * 255, 0, 255).astype(np.uint8), (2, 1, 0)).tofile(web / f"volumes/{kind}.bin")
    shape = reference["shape"]
    manifest = {"experiment_id": source["experiment_id"], "source_resolution_um": source["resolution_um"],
                "space": "native", "voxel_layout": "ras-native-v1", "overlay_orientation": "native-ras",
                "slice_counts": {"coronal": shape[1], "sagittal": shape[0], "axial": shape[2]},
                "volume_shape": shape, "volume_spacing_mm": reference["spacing_mm"], "volume_affine_mm": affine.tolist(),
                "volumes_3d": {"projection": "volumes/projection.bin", "injection": "volumes/injection.bin"}}
    pending = web / "manifest.json.part"
    pending.write_text(json.dumps(manifest), encoding="utf8")
    pending.replace(web / "manifest.json")
    return manifest
