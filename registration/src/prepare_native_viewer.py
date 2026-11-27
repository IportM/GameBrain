"""Prepare a scalar or RGB native grid without extraction or interpolation."""
import argparse
import json
from pathlib import Path
from time import time_ns

import nibabel as nib
import numpy as np
from task_progress import report_progress
from prepare_native_rgb import encode_rgb


def prepare(source: Path, output: Path) -> dict:
    image = nib.load(source)
    is_rgb = len(image.shape) == 4 and image.shape[-1] == 3
    if len(image.shape) != 3 and not is_rgb:
        raise ValueError("Select a scalar 3D NIfTI or a 4D RGB image with three colour channels.")
    if np.prod(image.shape, dtype=np.int64) * 4 > 512 * 1024**2:
        raise ValueError("Native image exceeds the current 512 MiB display limit.")
    if not np.all(np.isfinite(image.affine)) or abs(np.linalg.det(image.affine[:3, :3])) < 1e-12:
        raise ValueError("The NIfTI spatial transform is invalid.")
    report_progress("Reading native image")
    # Only permute/flip indices to RAS; retain obliquity, spacing and voxel values.
    canonical = nib.as_closest_canonical(image)
    rgb = None
    if is_rgb:
        rgb, encoding = encode_rgb(canonical)
        # Display support only: RGB magnitude is not a quantitative FA measurement.
        channels = rgb.astype(np.float32) / 255
        values = np.sqrt(np.sum(channels * channels, axis=-1)).astype("<f4")
        del channels
    else:
        values = np.asarray(canonical.dataobj, dtype="<f4")
    finite = values[np.isfinite(values)]
    if not finite.size:
        raise ValueError("The image has no finite values.")
    foreground = finite[finite != 0]
    low, high = np.percentile(foreground if foreground.size else finite, [1, 99])
    if high <= low:
        low, high = float(finite.min()), float(finite.max())
    if high <= low:
        high = low + 1
    units = image.header.get_xyzt_units()[0]
    factor = {"meter": 1000, "micron": 0.001, "mm": 1, "unknown": 1}[units]
    affine = np.asarray(canonical.affine).copy()
    affine[:3] *= factor
    spacing = nib.affines.voxel_sizes(affine)
    x, y, z = values.shape
    sx, sy, sz = spacing
    manifest = {
        "import_mode": "native",
        "native": {
            "image_kind": "rgb" if is_rgb else "scalar",
            "shape": [x, y, z], "affine_mm": affine.tolist(),
            "source_shape": list(image.shape[:3]), "source_affine": image.affine.tolist(),
            "source_units": units, "assumed_mm": units == "unknown",
            "spacing_mm": spacing.tolist(), "window": [float(low), float(high)],
            "range": [float(finite.min()), float(finite.max())],
        },
        "shape": [y, z, x], "spacing_mm": [float(sy), float(sz), float(sx)],
        "size_mm": [float(y * sy), float(z * sz), float(x * sx)],
        "slice_counts": {"coronal": y, "sagittal": x, "axial": z},
        "planes": {
            "coronal": {"spacing_mm": float(sy), "width_mm": float(x * sx), "height_mm": float(z * sz)},
            "sagittal": {"spacing_mm": float(sx), "width_mm": float(y * sy), "height_mm": float(z * sz)},
            "axial": {"spacing_mm": float(sz), "width_mm": float(x * sx), "height_mm": float(y * sy)},
        },
    }
    output.mkdir(parents=True, exist_ok=True)
    report_progress("Preparing native volume")
    values.tofile(output / "native-volume.bin")
    if rgb is not None:
        version = str(time_ns())
        relative = Path("native-rgb") / version / "volume.bin"
        (output / relative).parent.mkdir(parents=True, exist_ok=True)
        rgb.tofile(output / relative)
        metadata = {"version": version, "source_file": source.name,
                    "shape": [x, y, z], "path": relative.as_posix(), "encoding": encoding,
                    "source_units": units, "assumed_mm": units == "unknown"}
        (output / "native-rgb.json").write_text(json.dumps(metadata), encoding="utf8")
    temporary = output / "manifest.json.part"
    temporary.write_text(json.dumps(manifest), encoding="utf8")
    temporary.replace(output / "manifest.json")
    report_progress("Native image ready", 1, 1)
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    prepare(args.input, args.output)
