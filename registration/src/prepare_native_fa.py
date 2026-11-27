"""Attach a scalar FA to an existing native grid without resampling."""
import argparse
import json
from pathlib import Path

import nibabel as nib
import numpy as np


def prepare_fa(source: Path, web: Path, output: Path) -> dict:
    reference = json.loads((web / "manifest.json").read_text(encoding="utf8"))
    if reference.get("import_mode") != "native":
        raise ValueError("Open a native reference image before adding FA.")
    image = nib.load(source)
    if len(image.shape) != 3:
        raise ValueError("FA must be a scalar 3D NIfTI image.")
    if np.prod(image.shape, dtype=np.int64) * 4 > 512 * 1024**2:
        raise ValueError("FA exceeds the current 512 MiB display limit.")
    canonical = nib.as_closest_canonical(image)
    affine = canonical.affine.copy()
    affine[:3] *= {"mm": 1, "unknown": 1, "meter": 1000, "micron": .001}[image.header.get_xyzt_units()[0]]
    grid = reference["native"]
    if list(canonical.shape) != grid["shape"] or not np.allclose(affine, grid["affine_mm"], atol=1e-5, rtol=1e-5):
        raise ValueError("FA and reference do not share the same native grid. No automatic registration or resampling was applied.")
    values = np.asarray(canonical.dataobj, dtype="<f4")
    if not np.isfinite(values).all() or not np.count_nonzero(values):
        raise ValueError("FA must contain finite, non-empty scalar data.")
    low, high = np.percentile(values[values != 0], [1, 99])
    if high <= low:
        low, high = float(values.min()), float(values.max())
    if high <= low:
        high = low + 1
    output.mkdir(parents=True, exist_ok=True)
    values.tofile(output / "volume.bin")
    scalar = nib.Nifti1Image(values, affine)
    scalar.header.set_xyzt_units("mm")
    nib.save(scalar, output / "reference.nii.gz")
    metadata = {"version": output.name, "source_file": source.name,
                "path": (output / "volume.bin").relative_to(web).as_posix(),
                "reference_path": (output / "reference.nii.gz").relative_to(web).as_posix(),
                "window": [float(low), float(high)], "range": [float(values.min()), float(values.max())]}
    (output / "manifest.pending.json").write_text(json.dumps(metadata), encoding="utf8")
    return metadata


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--web", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    prepare_fa(args.input, args.web, args.output)
