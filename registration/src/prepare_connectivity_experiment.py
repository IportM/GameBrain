#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import urllib.request
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import perf_counter
from threading import Lock
from task_progress import report_progress

import nrrd
import numpy as np
from PIL import Image
from native_slices import plane_slice as native_plane_slice


PLANES = (
    {"name": "coronal", "axis": 0, "transpose": False},
    {"name": "sagittal", "axis": 2, "transpose": True},
    {"name": "axial", "axis": 1, "transpose": False},
)
VOLUMES = ("projection_density", "injection_density", "data_mask")
API_URL = "https://api.brain-map.org/grid_data/download_file/{experiment_id}"
DEFAULT_RESOLUTION_UM = 25
VOLUME_RESOLUTION_UM = 50
PREPARATION_VERSION = 3
OVERLAY_FORMAT = "png"
ATLAS_CENTER_MM = np.asarray((7.50001, 3.394489, 5.687737), dtype=np.float32)


class DownloadProgress:
    def __init__(self):
        self.lock = Lock()
        self.files = {}
        self.last_report = 0

    def update(self, image, completed, total, force=False):
        with self.lock:
            self.files[image] = (completed, total)
            now = perf_counter()
            if not force and now - self.last_report < 0.25:
                return
            self.last_report = now
            if len(self.files) == len(VOLUMES) and all(v[1] for v in self.files.values()):
                report_progress("Téléchargement des volumes Allen",
                                sum(v[0] for v in self.files.values()),
                                sum(v[1] for v in self.files.values()), "bytes")
            else:
                report_progress("Téléchargement des volumes Allen")


def download_volume(
    experiment_id: int,
    image: str,
    resolution: int,
    destination: Path,
    progress=None,
) -> None:
    if destination.exists() and destination.stat().st_size > 0:
        print(f"[CACHE] {destination.name}", flush=True)
        if progress:
            size = destination.stat().st_size
            progress.update(image, size, size, True)
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(destination.suffix + ".part")
    url = (
        API_URL.format(experiment_id=experiment_id)
        + f"?image={image}&resolution={resolution}"
    )
    print(f"[INFO] Téléchargement {image} à {resolution} µm", flush=True)
    started = perf_counter()
    request = urllib.request.Request(url, headers={"User-Agent": "GameBrain/0.1"})
    try:
        with urllib.request.urlopen(request, timeout=180) as response:
            total = int(response.headers.get("Content-Length", 0))
            if progress:
                progress.update(image, 0, total, True)
            with temporary.open("wb") as output:
                downloaded = 0
                last_progress = started
                while block := response.read(512 * 1024):
                    output.write(block)
                    downloaded += len(block)
                    if progress:
                        progress.update(image, downloaded, total)
                    if perf_counter() - last_progress >= 5:
                        print(f"[INFO] {image}: {downloaded / 1024**2:.1f} Mio reçus", flush=True)
                        last_progress = perf_counter()
            if downloaded == 0 or (total and downloaded != total):
                raise ValueError(f"Incomplete Allen download: {image} ({downloaded}/{total} bytes)")
            if progress:
                progress.update(image, downloaded, total or downloaded, True)
        temporary.replace(destination)
        print(f"[OK] {image} téléchargé en {perf_counter() - started:.1f} s", flush=True)
    finally:
        temporary.unlink(missing_ok=True)


def extract_slice(
    volume: np.ndarray, axis: int, index: int, transpose: bool
) -> np.ndarray:
    # Basic indexing avoids np.take's full-volume copy for Fortran-ordered NRRD arrays.
    selection = [slice(None)] * volume.ndim
    selection[axis] = index
    result = np.asarray(volume[tuple(selection)])
    return result.T if transpose else result


def read_cached_volume(path: Path) -> np.ndarray:
    try:
        return np.asarray(nrrd.read(path)[0])
    except (nrrd.NRRDError, ValueError, EOFError, zlib.error) as error:
        # This is GameBrain's downloaded copy, never a user-supplied image.
        path.unlink(missing_ok=True)
        raise ValueError(f"Invalid Allen volume: {path.name}. Retry to download it again.") from error


def projection_strength(projection: np.ndarray, valid: np.ndarray) -> np.ndarray:
    projection = np.where(valid, np.clip(projection, 0, 1), 0)
    strength = np.log1p(projection * 1000) / np.log1p(1000)
    strength[projection < 1e-4] = 0
    return strength


def injection_strength(injection: np.ndarray, valid: np.ndarray) -> np.ndarray:
    injection = np.where(valid, np.clip(injection, 0, 1), 0)
    strength = np.sqrt(injection)
    strength[injection < 0.01] = 0
    return strength


def projection_rgba(projection: np.ndarray, valid: np.ndarray) -> np.ndarray:
    strength = projection_strength(projection, valid)

    rgba = np.zeros((*projection.shape, 4), dtype=np.uint8)
    rgba[..., 0] = (35 + 205 * strength).astype(np.uint8)
    rgba[..., 1] = (135 + 110 * strength).astype(np.uint8)
    rgba[..., 2] = (150 - 95 * strength).astype(np.uint8)
    rgba[..., 3] = (255 * strength).astype(np.uint8)
    return rgba


def injection_rgba(injection: np.ndarray, valid: np.ndarray) -> np.ndarray:
    strength = injection_strength(injection, valid)

    rgba = np.zeros((*injection.shape, 4), dtype=np.uint8)
    injection_pixels = strength > 0
    rgba[injection_pixels, 0] = 255
    rgba[injection_pixels, 1] = (
        65 + 110 * (1 - strength[injection_pixels])
    ).astype(np.uint8)
    rgba[injection_pixels, 2] = 55
    rgba[injection_pixels, 3] = (255 * strength[injection_pixels]).astype(
        np.uint8
    )
    return rgba


def downsample_strength(
    strength: np.ndarray,
    resolution_um: int,
    target_resolution_um: int = 100,
) -> np.ndarray:
    factor = max(1, target_resolution_um // resolution_um)
    usable_shape = tuple(size - size % factor for size in strength.shape)
    cropped = strength[tuple(slice(0, size) for size in usable_shape)]
    pooled_shape: list[int] = []
    for size in usable_shape:
        pooled_shape.extend((size // factor, factor))
    return cropped.reshape(pooled_shape).max(axis=(1, 3, 5))


def export_point_cloud(
    strength: np.ndarray,
    resolution_um: int,
    output: Path,
    target_resolution_um: int = 100,
) -> int:
    factor = max(1, target_resolution_um // resolution_um)
    pooled = downsample_strength(strength, resolution_um, target_resolution_um)
    indexes = np.argwhere(pooled > 0)
    positions = (
        (indexes.astype(np.float32) * factor + (factor - 1) / 2)
        * (resolution_um / 1000.0)
        - ATLAS_CENTER_MM
    )
    records = np.column_stack((positions, pooled[tuple(indexes.T)])).astype("<f4")
    output.parent.mkdir(parents=True, exist_ok=True)
    records.tofile(output)
    return int(len(records))


def export_volume(
    strength: np.ndarray,
    resolution_um: int,
    output: Path,
    target_resolution_um: int = VOLUME_RESOLUTION_UM,
) -> tuple[int, int, int]:
    pooled = downsample_strength(strength, resolution_um, target_resolution_um)
    texture_order = np.transpose(np.clip(pooled * 255, 0, 255).astype(np.uint8), (2, 1, 0))
    output.parent.mkdir(parents=True, exist_ok=True)
    texture_order.tofile(output)
    return tuple(int(size) for size in pooled.shape)


def injection_marker(
    strength: np.ndarray,
    resolution_um: int,
) -> tuple[list[float], float]:
    indexes = np.argwhere(strength > 0)
    if len(indexes) == 0:
        return [0.0, 0.0, 0.0], 0.15
    weights = strength[tuple(indexes.T)].astype(np.float64)
    center = np.average(indexes.astype(np.float64), axis=0, weights=weights)
    center_mm = center * (resolution_um / 1000.0) - ATLAS_CENTER_MM
    voxel_volume = (resolution_um / 1000.0) ** 3
    equivalent_radius = ((3 * len(indexes) * voxel_volume) / (4 * np.pi)) ** (1 / 3)
    return [round(float(value), 5) for value in center_mm], round(
        float(np.clip(equivalent_radius, 0.15, 0.5)), 5
    )


def export_overlays(
    projection: np.ndarray,
    injection: np.ndarray,
    valid_mask: np.ndarray,
    output: Path,
    *,
    native_space: bool = False,
) -> dict[str, int]:
    counts: dict[str, int] = {}
    started = perf_counter()
    total = sum(projection.shape[int(p["axis"])] for p in PLANES)
    done = 0
    report_progress("Préparation des coupes", 0, total)
    for plane in PLANES:
        name = str(plane["name"])
        axis = int(plane["axis"])
        transpose = bool(plane["transpose"])
        count = int(projection.shape[axis])
        counts[name] = count
        width = max(3, len(str(count - 1)))
        projection_output = output / "overlays" / "projection" / name
        injection_output = output / "overlays" / "injection" / name
        projection_output.mkdir(parents=True, exist_ok=True)
        injection_output.mkdir(parents=True, exist_ok=True)
        def read_slice(volume: np.ndarray, index: int) -> np.ndarray:
            if native_space:
                return native_plane_slice(volume, name, index)
            return extract_slice(volume, axis, index, transpose)

        def write_slice(index: int) -> None:
            projection_slice = read_slice(projection, index)
            injection_slice = read_slice(injection, index)
            valid_slice = read_slice(valid_mask, index)
            for layer_output, rgba in (
                (projection_output, projection_rgba(projection_slice, valid_slice)),
                (injection_output, injection_rgba(injection_slice, valid_slice)),
            ):
                Image.fromarray(rgba, mode="RGBA").save(
                    layer_output / f"{name}-{index:0{width}d}.{OVERLAY_FORMAT}",
                    format="PNG",
                    compress_level=3,
                )
        with ThreadPoolExecutor(max_workers=min(4, os.cpu_count() or 1)) as executor:
            for completed, _ in enumerate(executor.map(write_slice, range(count)), start=1):
                if completed % 5 == 0 or completed == count:
                    report_progress("Préparation des coupes", done + completed, total)
                if completed % 25 == 0 or completed == count:
                    print(f"[INFO] Coupes {name}: {completed}/{count}", flush=True)
        done += count
    print(f"[OK] Slice extraction, color mapping and encoding: {perf_counter() - started:.1f} s", flush=True)
    return counts


def ensure_annotation(path: Path, resolution: int) -> None:
    if path.is_file() and path.stat().st_size > 0:
        return
    url = ("https://download.alleninstitute.org/informatics-archive/current-release/"
           f"mouse_ccf/annotation/ccf_2017/annotation_{resolution}.nrrd")
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".part")
    print(f"[INFO] Downloading Allen CCF2017 annotation at {resolution} um (one-time resource)", flush=True)
    report_progress("Downloading Allen annotation")
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "GameBrain/0.1"})
        with urllib.request.urlopen(request, timeout=180) as response, temporary.open("wb") as stream:
            total = int(response.headers.get("Content-Length", 0))
            completed = 0
            while block := response.read(512 * 1024):
                stream.write(block)
                completed += len(block)
                report_progress("Downloading Allen annotation", completed, total or None, "bytes")
        if total and completed != total:
            raise ValueError("Incomplete Allen annotation download")
        header = nrrd.read_header(str(temporary))
        expected = np.rint(np.asarray([13200, 8000, 11400]) / resolution).astype(int)
        if not np.array_equal(header.get("sizes"), expected):
            raise ValueError("Unexpected Allen annotation dimensions")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Télécharge et prépare une expérience Allen Connectivity."
    )
    parser.add_argument("--experiment-id", type=int, required=True)
    parser.add_argument("--resolution", type=int, choices=(25, 50, 100), default=DEFAULT_RESOLUTION_UM)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--defer-publication", action="store_true",
                        help="Leave the manifest pending for the server to validate and publish.")
    parser.add_argument(
        "--annotation-mask",
        type=Path,
        help="Volume d'annotations Allen utilisé pour limiter le signal au cerveau.",
    )
    args = parser.parse_args()
    if args.experiment_id <= 0:
        raise ValueError("L'identifiant d'expérience doit être positif")

    output = args.output.expanduser().resolve()
    raw = output / "raw"
    web = output / "web"
    paths = {
        image: raw / f"{image}_{args.resolution}.nrrd" for image in VOLUMES
    }
    started = perf_counter()
    print("[INFO] Récupération des trois volumes Allen en parallèle", flush=True)
    progress = DownloadProgress()
    with ThreadPoolExecutor(max_workers=3) as executor:
        futures = [
            executor.submit(download_volume, args.experiment_id, image, args.resolution, path, progress)
            for image, path in paths.items()
        ]
        for future in futures:
            future.result()
    print(f"[OK] Volumes disponibles en {perf_counter() - started:.1f} s", flush=True)

    print("[INFO] Lecture des volumes et du masque anatomique", flush=True)
    report_progress("Lecture des volumes")
    volumes = {image: read_cached_volume(path) for image, path in paths.items()}
    shapes = {image: volume.shape for image, volume in volumes.items()}
    if len(set(shapes.values())) != 1:
        raise ValueError(f"Grilles Allen incompatibles : {shapes}")
    if volumes["projection_density"].ndim != 3:
        raise ValueError("Le volume de projection Allen doit être 3D")

    project_root = Path(__file__).resolve().parents[2]
    annotation_path = args.annotation_mask or (
        project_root
        / "registration"
        / "resources"
        / f"annotation_{args.resolution}.nrrd"
    )
    annotation_path = annotation_path.expanduser().resolve()
    if args.annotation_mask is None:
        ensure_annotation(annotation_path, args.resolution)
    if not annotation_path.is_file():
        raise ValueError(
            f"Masque anatomique Allen introuvable pour {args.resolution} µm : "
            f"{annotation_path}"
        )
    annotation = np.asarray(nrrd.read(annotation_path)[0])
    if annotation.shape != volumes["projection_density"].shape:
        raise ValueError(
            "Grille du masque anatomique incompatible : "
            f"signal {volumes['projection_density'].shape}, "
            f"annotations {annotation.shape}"
        )
    valid_mask = (volumes["data_mask"] > 0) & (annotation > 0)

    if not args.defer_publication:
        (web / "manifest.json").unlink(missing_ok=True)
    slices_started = perf_counter()
    print("[INFO] Préparation des coupes sans perte", flush=True)
    counts = export_overlays(
        volumes["projection_density"].astype(np.float32, copy=False),
        volumes["injection_density"].astype(np.float32, copy=False),
        valid_mask,
        web,
    )
    print(f"[OK] Coupes préparées en {perf_counter() - slices_started:.1f} s", flush=True)
    print("[INFO] Préparation des volumes 3D", flush=True)
    report_progress("Préparation du modèle 3D")
    projection_signal = projection_strength(volumes["projection_density"], valid_mask)
    injection_signal = injection_strength(volumes["injection_density"], valid_mask)
    point_clouds = {
        "projection": {
            "path": "point-clouds/projection.bin",
            "count": export_point_cloud(
                projection_signal,
                args.resolution,
                web / "point-clouds" / "projection.bin",
            ),
        },
        "injection": {
            "path": "point-clouds/injection.bin",
            "count": export_point_cloud(
                injection_signal,
                args.resolution,
                web / "point-clouds" / "injection.bin",
            ),
        },
    }
    projection_volume = export_volume(
        projection_signal,
        args.resolution,
        web / "volumes" / "projection.bin",
    )
    injection_volume = export_volume(
        injection_signal,
        args.resolution,
        web / "volumes" / "injection.bin",
    )
    if projection_volume != injection_volume:
        raise ValueError("Les volumes 3D de connectivité ont des dimensions incompatibles")
    marker_center, marker_radius = injection_marker(
        injection_signal,
        args.resolution,
    )
    manifest = {
        "preparation_version": PREPARATION_VERSION,
        "overlay_format": OVERLAY_FORMAT,
        "experiment_id": args.experiment_id,
        "resolution_um": args.resolution,
        "shape": list(volumes["projection_density"].shape),
        "slice_counts": counts,
        "projection_color": "yellow-green",
        "injection_color": "orange-red",
        "overlay_layers": ["projection", "injection"],
        "point_cloud_resolution_um": max(100, args.resolution),
        "point_clouds": point_clouds,
        "volume_resolution_um": max(VOLUME_RESOLUTION_UM, args.resolution),
        "volume_shape": list(projection_volume),
        "volumes_3d": {
            "projection": "volumes/projection.bin",
            "injection": "volumes/injection.bin",
        },
        "injection_marker": {
            "center_mm": marker_center,
            "radius_mm": marker_radius,
        },
        "anatomical_mask": annotation_path.name,
        "volumes": {image: path.relative_to(output).as_posix() for image, path in paths.items()},
    }
    web.mkdir(parents=True, exist_ok=True)
    manifest_path = web / ("manifest.pending.json" if args.defer_publication else "manifest.json")
    temporary = manifest_path.with_suffix(".json.part")
    temporary.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    temporary.replace(manifest_path)
    print(f"[OK] Expérience Allen {args.experiment_id} prête : {web}", flush=True)
    print(f"[OK] Durée totale: {perf_counter() - started:.1f} s", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as error:
        print(f"[ERROR] {error}", flush=True)
        raise SystemExit(1)
