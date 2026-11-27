"""Attach RGB voxels to a matching native reference, without resampling."""
import argparse
import json
from pathlib import Path
import nibabel as nib
import numpy as np


def encode_rgb(image):
    if len(image.shape) != 4 or image.shape[-1] != 3:
        raise ValueError("Expected a 4D RGB NIfTI with exactly three colour channels.")
    if np.prod(image.shape, dtype=np.int64) > 512 * 1024**2:
        raise ValueError("RGB image exceeds the current display limit.")
    data = np.asarray(image.dataobj)
    if not np.all(np.isfinite(data)):
        raise ValueError("RGB contains non-finite values.")
    low, high = float(data.min()), float(data.max())
    if low < 0 or high > 255:
        raise ValueError("RGB values must be in [0, 1] or [0, 255].")
    encoding = "uint8"
    if np.issubdtype(data.dtype, np.floating) and high <= 1:
        data = np.rint(data * 255)
        encoding = "float-0-1"
    return np.rint(data).astype(np.uint8), encoding


def prepare_rgb(source: Path, web: Path, output: Path) -> dict:
    reference = json.loads((web / "manifest.json").read_text(encoding="utf8"))
    if reference.get("import_mode") != "native":
        raise ValueError("Open a native reference image before adding RGB.")
    image = nib.load(source)
    if len(image.shape) != 4 or image.shape[-1] != 3:
        raise ValueError("Expected a 4D RGB NIfTI with exactly three colour channels.")
    canonical = nib.as_closest_canonical(image)
    units = image.header.get_xyzt_units()[0]
    affine = canonical.affine.copy()
    affine[:3] *= {"mm": 1, "unknown": 1, "meter": 1000, "micron": .001}[units]
    grid = reference["native"]
    if list(canonical.shape[:3]) != grid["shape"] or not np.allclose(
        affine, grid["affine_mm"], rtol=1e-5, atol=1e-5
    ):
        raise ValueError("RGB and reference do not share the same native grid. No automatic registration or resampling was applied.")
    rgb, encoding = encode_rgb(canonical)
    output.mkdir(parents=True, exist_ok=True)
    rgb.tofile(output / "volume.bin")
    metadata = {
        "version": output.name, "source_file": source.name,
        "shape": grid["shape"], "path": (output / "volume.bin").relative_to(web).as_posix(),
        "encoding": encoding, "source_units": units, "assumed_mm": units == "unknown",
    }
    temporary = output / "manifest.json.part"
    temporary.write_text(json.dumps(metadata), encoding="utf8")
    temporary.replace(output / "manifest.json")
    return metadata


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--web", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    prepare_rgb(args.input, args.web, args.output)
