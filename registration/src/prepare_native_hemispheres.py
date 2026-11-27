"""Project Allen hemispheres with the existing inverse transforms; no registration."""
import argparse
import json
import os
from pathlib import Path

import nibabel as nib
import numpy as np

from native_slices import display_grid
from resource_paths import resolve_atlas_resource


def allen_hemispheres(shape):
    # registration_grid() places Allen's increasing L->R ML coordinate on axis 0.
    result = np.empty(shape, dtype=np.uint8)
    result[:shape[0] // 2] = 1
    result[shape[0] // 2:] = 2
    return result


def prepare(registration: Path, ants_module=None):
    core = registration / "registration_manifest.json"
    manifest = json.loads(core.read_text(encoding="utf8"))
    output = registration / "native-web"
    output.mkdir(exist_ok=True)
    marker = output / "native-hemispheres.json"
    signature = {"version": 1, "core_mtime_ns": str(core.stat().st_mtime_ns)}
    targets = [output / "native-hemispheres.bin", output / "native-hemispheres.npy"]
    if marker.exists() and json.loads(marker.read_text(encoding="utf8")) == signature and all(path.exists() for path in targets):
        return
    if ants_module is None:
        os.environ.setdefault("ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS", "4")
        import ants as ants_module
    atlas_path = resolve_atlas_resource(manifest["template"], registration)
    atlas_header = nib.load(atlas_path)
    if atlas_path.name != "registration_allen_ccf2017_100um.nii.gz" or atlas_header.shape != (114, 132, 80) or not np.allclose(atlas_header.affine, np.diag([.1, .1, .1, 1]), atol=1e-5):
        raise ValueError("Hemisphere projection requires the verified Allen registration grid (ML/AP/DV).")
    atlas = ants_module.image_read(str(atlas_path))
    reference_path = registration / manifest["outputs"]["brain"]
    reference = ants_module.image_read(str(reference_path))
    # The atlas midplane extends beyond its intensity FOV. Padding covers the
    # interpolation footprint at atlas edges without inventing a native midline.
    padding = 4
    values = np.pad(allen_hemispheres(atlas.shape), padding, mode="edge")
    origin = np.asarray(atlas.origin) - np.asarray(atlas.direction) @ (np.asarray(atlas.spacing) * padding)
    source = ants_module.from_numpy(values, origin=tuple(origin), spacing=atlas.spacing, direction=atlas.direction)
    transforms = [str(registration / path) for path in manifest["transforms"]["inverse"]]
    projected = ants_module.apply_transforms(fixed=reference, moving=source, transformlist=transforms,
        whichtoinvert=[path.endswith(".mat") for path in transforms], interpolator="nearestNeighbor")
    side = np.asarray(projected.numpy(), dtype=np.uint8)
    labels_image = nib.load(registration / manifest["outputs"]["labels_in_native"])
    native_image = nib.load(reference_path)
    if side.shape != native_image.shape or labels_image.shape != native_image.shape or not np.allclose(labels_image.affine, native_image.affine):
        raise ValueError("Hemisphere projection does not match the native labels.")
    side[np.asarray(labels_image.dataobj) == 0] = 0
    if np.any(side > 2) or np.any((np.asarray(labels_image.dataobj) > 0) & (side == 0)):
        raise ValueError("Native atlas labels have invalid or missing hemisphere assignments.")
    canonical = nib.as_closest_canonical(nib.Nifti1Image(side, native_image.affine))
    raw = targets[0].with_suffix(".bin.part")
    np.asarray(canonical.dataobj, dtype=np.uint8).tofile(raw)
    raw.replace(targets[0])
    cache = targets[1].with_suffix(".npy.part")
    with cache.open("wb") as stream:
        np.save(stream, display_grid(side), allow_pickle=False)
    cache.replace(targets[1])
    for pattern in ("*-left.glb", "*-right.glb"):
        for mesh in (output / "detailed-regions").glob(pattern):
            mesh.unlink()
    temporary = marker.with_suffix(".json.part")
    temporary.write_text(json.dumps(signature), encoding="utf8")
    temporary.replace(marker)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--registration", type=Path, required=True)
    prepare(parser.parse_args().registration.resolve())
