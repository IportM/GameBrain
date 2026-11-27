"""Sampling and geometry shared by the regional readout and the CSV export."""
from pathlib import Path

import nibabel as nib
import numpy as np


def load_measurement_grid(source: Path, annotations: Path):
    image = nib.load(source)
    labels = nib.load(annotations)
    if len(image.shape) not in (3, 4) or (len(image.shape) == 4 and image.shape[3] != 1):
        raise ValueError(f"Expected a scalar 3D modality, received {image.shape}")
    if image.get_data_dtype().kind not in "iuf":
        raise ValueError("Regional measurements require real, numeric voxel values.")

    mm_per_unit = {"meter": 1000.0, "mm": 1.0, "micron": 0.001, "unknown": None}
    scales = [mm_per_unit[im.header.get_xyzt_units()[0]] for im in (image, labels)]
    if (scales[0] is None) != (scales[1] is None):
        raise ValueError("Cannot verify the measurement grid: only one NIfTI declares spatial units.")
    grids = [im.affine[:3, :] * (scale or 1.0) for im, scale in zip((image, labels), scales)]
    if (image.shape[:3] != labels.shape or not all(np.isfinite(grid).all() for grid in grids)
            or not np.allclose(grids[0], grids[1], rtol=1e-5, atol=1e-4)):
        raise ValueError("Modality and Allen annotations do not share the same measurement grid.")
    volume = float(abs(np.linalg.det(grids[0][:, :3])))
    if not np.isfinite(volume) or volume == 0:
        raise ValueError("Invalid NIfTI voxel geometry.")
    data = np.asanyarray(image.dataobj) if len(image.shape) == 3 else image.dataobj[..., 0]
    return data, np.asarray(labels.dataobj, dtype=np.int32), volume if scales[0] is not None else None


def sampled_values(values, include_zeros: bool):
    valid = np.isfinite(values)
    if not include_zeros:
        valid &= values != 0
    return values[valid]


def summarize(values):
    if not values.size:
        return None
    p05, p25, median, p75, p95 = np.percentile(values, [5, 25, 50, 75, 95])
    return {
        "mean": float(np.mean(values, dtype=np.float64)), "std": float(np.std(values, dtype=np.float64)),
        "median": float(median), "min": float(values.min()), "max": float(values.max()),
        "p05": float(p05), "p25": float(p25), "p75": float(p75), "p95": float(p95),
    }
