"""Convert a TrackVis tractogram to centered RAS-mm lines for display."""
import argparse
import json
from pathlib import Path
import nibabel as nib
import numpy as np


def prepare_tractogram(source: Path, web: Path, output: Path) -> dict:
    reference = json.loads((web / "manifest.json").read_text(encoding="utf8"))
    if reference.get("import_mode") != "native":
        raise ValueError("Open a native reference image before adding a tractogram.")
    if source.suffix.lower() != ".trk":
        raise ValueError("This first version supports TrackVis .trk files.")
    loaded = nib.streamlines.load(str(source), lazy_load=True)
    grid = reference["native"]
    source_affine = np.asarray(grid["source_affine"], dtype=float).copy()
    source_affine[:3] *= {"mm": 1, "unknown": 1, "meter": 1000, "micron": .001}[grid["source_units"]]
    if not np.array_equal(loaded.header["dimensions"], grid["source_shape"]):
        raise ValueError("The tractogram reference dimensions do not match this image.")
    if not np.allclose(loaded.header["voxel_to_rasmm"], source_affine, atol=1e-4, rtol=1e-5):
        raise ValueError("The tractogram reference transform does not match this image. No registration was applied.")
    affine = np.asarray(grid["affine_mm"], dtype=float)
    center = nib.affines.apply_affine(affine, (np.asarray(grid["shape"]) - 1) / 2)
    output.mkdir(parents=True, exist_ok=True)
    offsets = [0]
    lower, upper = np.full(3, np.inf), np.full(3, -np.inf)
    skipped = 0
    with (output / "positions.bin").open("wb") as stream:
        # NiBabel handles TrackVis voxel-corner conventions and the world transform.
        for trajectory in loaded.tractogram.to_world(lazy=True).streamlines:
            if len(trajectory) < 2:
                skipped += 1
                continue
            points = np.asarray(trajectory, dtype=float) - center
            if not np.all(np.isfinite(points)):
                raise ValueError("The tractogram contains invalid coordinates.")
            total = offsets[-1] + len(points)
            if total > 6_000_000 or len(offsets) > 200_000:
                raise ValueError("Tractogram exceeds the current display limit (6 million points / 200,000 trajectories).")
            stream.write(np.asarray(points, dtype="<f4").tobytes())
            offsets.append(total)
            lower = np.minimum(lower, points.min(axis=0))
            upper = np.maximum(upper, points.max(axis=0))
    if len(offsets) == 1:
        raise ValueError("The tractogram has no valid trajectories.")
    np.asarray(offsets, dtype="<u4").tofile(output / "offsets.bin")
    metadata = {
        "id": output.name, "source_file": source.name, "name": source.stem,
        "point_count": offsets[-1], "streamline_count": len(offsets) - 1,
        "segment_count": offsets[-1] - len(offsets) + 1,
        "bounds_mm": [lower.tolist(), upper.tolist()], "skipped_short": skipped,
        "coordinate_system": "centered-RAS-mm", "display_only": True,
    }
    (output / "manifest.pending.json").write_text(json.dumps(metadata), encoding="utf8")
    return metadata


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--web", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    prepare_tractogram(args.input, args.web, args.output)
