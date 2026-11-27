"""Slice geometry for GameBrain's imported-image display grid (not Allen CCF)."""
import numpy as np


PLANES = {
    "coronal": {"axis": 0},
    "sagittal": {"axis": 2},
    "axial": {"axis": 1},
}


def display_grid(native: np.ndarray) -> np.ndarray:
    return np.flip(native.transpose(1, 2, 0), axis=(0, 1))


def plane_slice(volume: np.ndarray, plane: str, index: int) -> np.ndarray:
    if plane == "sagittal":
        return volume[::-1, :, index].T
    if plane == "coronal":
        return volume[index, :, :]
    if plane == "axial":
        return volume[:, index, :]
    raise ValueError(f"Unknown native slice plane: {plane}")
