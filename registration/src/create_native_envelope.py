"""Display-only signal envelope. Not a brain-extraction or analysis mask."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy import ndimage
from skimage import measure
import trimesh


def signal_mask(values: np.ndarray) -> tuple[np.ndarray, float]:
    magnitude = np.abs(values)
    valid = magnitude[np.isfinite(magnitude) & (magnitude > 0)]
    if not valid.size:
        raise ValueError("No nonzero signal is available for an envelope.")
    threshold = float(np.percentile(valid, 99)) * 0.01
    mask = np.isfinite(magnitude) & (magnitude > threshold)
    labels, count = ndimage.label(mask)
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    if count == 0 or sizes.max() < 8:
        raise ValueError("Not enough connected signal to create an envelope.")
    mask = labels == int(sizes.argmax())
    # Padding prevents closing from eroding data touching a volume boundary.
    padded = np.pad(mask, 2)
    padded = ndimage.binary_closing(padded, iterations=1)
    padded = ndimage.binary_fill_holes(padded)
    return padded[2:-2, 2:-2, 2:-2], threshold


def create_envelope(web: Path) -> dict:
    manifest = json.loads((web / "manifest.json").read_text(encoding="utf8"))
    if manifest.get("import_mode") != "native":
        raise ValueError("A native scalar import is required.")
    grid = manifest["native"]
    path = web / grid.get("fa", {}).get("path", "native-volume.bin")
    if not path.resolve().is_relative_to(web.resolve()):
        raise ValueError("Invalid scalar volume path.")
    values = np.memmap(path, mode="r", dtype="<f4", shape=tuple(grid["shape"]))
    mask, threshold = signal_mask(values)
    smooth = ndimage.gaussian_filter(np.pad(mask, 2).astype(np.float32), sigma=1.0)
    vertices, faces, _, _ = measure.marching_cubes(smooth, level=0.5)
    vertices -= 2
    affine = np.asarray(grid["affine_mm"], dtype=float)
    center = (np.asarray(grid["shape"], dtype=float) - 1) / 2
    # Match the centered RAS-millimetre coordinates of NativeViewer's slice planes.
    vertices = (vertices - center) @ affine[:3, :3].T
    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=True)
    trimesh.smoothing.filter_humphrey(mesh, alpha=0.1, beta=0.5, iterations=3)
    trimesh.repair.fix_normals(mesh, multibody=True)
    temporary = web / "signal-envelope.glb.part"
    mesh.export(temporary, file_type="glb", include_normals=True)
    temporary.replace(web / "signal-envelope.glb")
    temporary_mask = web / "signal-envelope-mask.bin.part"
    mask.astype(np.uint8).tofile(temporary_mask)
    temporary_mask.replace(web / "signal-envelope-mask.bin")
    result = {
        "method": "signal-envelope-v2", "display_only": True,
        "threshold": threshold, "threshold_method": "1% of the 99th percentile of absolute nonzero signal",
        "mask_voxels": int(mask.sum()), "triangles": len(mesh.faces),
        "bounds_mm": mesh.bounds.tolist(),
    }
    temporary = web / "signal-envelope.json.part"
    temporary.write_text(json.dumps(result), encoding="utf8")
    temporary.replace(web / "signal-envelope.json")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--web", type=Path, required=True)
    print(json.dumps(create_envelope(parser.parse_args().web)))
