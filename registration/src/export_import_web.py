import argparse
import json
from pathlib import Path
from task_progress import report_progress

import nibabel as nib
import numpy as np
import trimesh
from PIL import Image
from scipy import ndimage
from skimage import measure


from native_slices import PLANES, display_grid, plane_slice


def export_slices(volume: np.ndarray, mask: np.ndarray, output: Path) -> dict[str, int]:
    finite = volume[np.isfinite(volume)]
    positive = finite[finite > 0]
    if not finite.size:
        raise ValueError("The image has no finite voxel values.")
    low, high = np.percentile(positive if positive.size else finite, (1, 99.5))
    counts: dict[str, int] = {}
    total = sum(volume.shape[int(p["axis"])] for p in PLANES.values())
    completed = 0
    report_progress("Préparation des coupes", 0, total)
    for plane, definition in PLANES.items():
        count = int(volume.shape[int(definition["axis"])])
        counts[plane] = count
        width = max(3, len(str(count - 1)))
        plane_dir = output / "slices" / plane
        plane_3d_dir = output / "slices-3d" / plane
        mask_outline_dir = output / "mask-outline" / plane
        plane_dir.mkdir(parents=True, exist_ok=True)
        plane_3d_dir.mkdir(parents=True, exist_ok=True)
        mask_outline_dir.mkdir(parents=True, exist_ok=True)
        for index in range(count):
            image_slice = plane_slice(volume, plane, index)
            normalized = np.clip((image_slice - low) / max(high - low, 1e-6), 0, 1)
            gray = (normalized * 255).astype(np.uint8)
            file_name = f"{plane}-{index:0{width}d}.webp"
            Image.fromarray(gray, mode="L").save(
                plane_dir / file_name,
                format="WEBP",
                quality=88,
                method=4,
            )
            mask_slice = plane_slice(mask, plane, index)
            alpha = np.where(mask_slice, 255, 0).astype(np.uint8)
            rgba = np.dstack((gray, gray, gray, alpha))
            Image.fromarray(rgba, mode="RGBA").save(
                plane_3d_dir / file_name,
                format="WEBP",
                lossless=True,
                method=4,
            )
            boundary = np.logical_xor(
                mask_slice,
                ndimage.binary_erosion(mask_slice, iterations=1, border_value=0),
            )
            boundary = ndimage.binary_dilation(boundary, iterations=1)
            outline = np.zeros((*gray.shape, 4), dtype=np.uint8)
            outline[boundary] = (82, 226, 139, 245)
            Image.fromarray(outline, mode="RGBA").save(
                mask_outline_dir / file_name,
                format="WEBP",
                lossless=True,
                method=4,
            )
            completed += 1
            if completed % 5 == 0 or completed == total:
                report_progress("Préparation des coupes", completed, total)
    return counts


def export_mesh(mask: np.ndarray, spacing_mm: np.ndarray, output: Path) -> None:
    smooth = ndimage.gaussian_filter(mask.astype(np.float32), sigma=1.1)
    vertices, faces, _, _ = measure.marching_cubes(
        smooth, level=0.5, spacing=tuple(spacing_mm * 1000)
    )
    center = (np.asarray(mask.shape, dtype=np.float32) - 1) * spacing_mm * 500
    vertices -= center
    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=True)
    trimesh.smoothing.filter_humphrey(mesh, alpha=0.1, beta=0.5, iterations=4)
    mesh.remove_unreferenced_vertices()
    trimesh.repair.fix_normals(mesh, multibody=True)
    if mesh.is_watertight and mesh.volume < 0:
        mesh.invert()
    mesh.visual = trimesh.visual.ColorVisuals(
        mesh=mesh, face_colors=(205, 216, 211, 255)
    )
    mesh.export(output / "subject.glb", file_type="glb")


def main() -> None:
    parser = argparse.ArgumentParser(description="Prépare un NIfTI natif pour le visualiseur")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--mask", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--reindexed-reference", action="store_true")
    args = parser.parse_args()
    source = args.input.resolve()
    mask_source = args.mask.resolve() if args.mask else None
    output = args.output.resolve()
    image = nib.load(source)
    mask_image = nib.load(mask_source) if mask_source else None
    if len(image.shape) != 3 or (mask_image is not None and (mask_image.shape != image.shape or not np.allclose(
        mask_image.affine, image.affine, rtol=1e-5, atol=1e-4
    ))):
        raise ValueError("The brain mask and reference must share the same native 3D grid.")
    native_volume = np.asarray(image.dataobj, dtype=np.float32)
    volume = display_grid(native_volume)
    native_mask = np.asarray(mask_image.dataobj) > 0.5 if mask_image is not None else np.ones(image.shape, dtype=bool)
    mask = display_grid(native_mask)
    factor = {"meter": 1000, "micron": .001, "mm": 1, "unknown": 1}[image.header.get_xyzt_units()[0]]
    native_spacing = np.asarray(image.header.get_zooms()[:3], dtype=np.float32) * factor
    spacing = native_spacing[[1, 2, 0]]
    if np.any(spacing <= 0):
        raise ValueError(f"Espacement NIfTI invalide : {spacing.tolist()}")

    output.mkdir(parents=True, exist_ok=True)
    counts = export_slices(volume, mask, output)
    report_progress("Préparation du modèle 3D")
    if mask_image is not None:
        if not native_mask.any():
            raise ValueError("The brain mask is empty.")
        export_mesh(mask, spacing, output)
        np.asarray(mask, dtype=np.uint8).tofile(output / "brain-mask.uint8")
    report_progress("Finalisation")
    size = np.asarray(volume.shape, dtype=np.float32) * spacing
    manifest = {
        "shape": [int(value) for value in volume.shape],
        "spacing_mm": [float(value) for value in spacing],
        "size_mm": [float(value) for value in size],
        "slice_counts": counts,
        "planes": {
            "coronal": {
                "spacing_mm": float(spacing[0]),
                "width_mm": float(size[2]),
                "height_mm": float(size[1]),
            },
            "sagittal": {
                "spacing_mm": float(spacing[2]),
                "width_mm": float(size[0]),
                "height_mm": float(size[1]),
            },
            "axial": {
                "spacing_mm": float(spacing[1]),
                "width_mm": float(size[2]),
                "height_mm": float(size[0]),
            },
        },
        "orientation": "site_allen_axes",
        "reindexed_reference": args.reindexed_reference,
        "mask_available": mask_image is not None,
        "reference_kind": "image" if mask_image is None else "anatomical",
        "mesh": "subject.glb" if mask_image is not None else None,
    }
    (output / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"[OK] Image prête pour le visualiseur : {output}", flush=True)


if __name__ == "__main__":
    main()
