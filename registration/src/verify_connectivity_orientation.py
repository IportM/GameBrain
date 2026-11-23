#!/usr/bin/env python3
"""Read-only orientation audit using cached grids and Allen hemisphere records."""
import json
from pathlib import Path
import urllib.request

import nrrd
import numpy as np

from compare_connectivity_hemispheres import fetch_unionizes
from prepare_connectivity_experiment import ATLAS_CENTER_MM, downsample_strength, injection_strength


def main():
    root = Path(__file__).resolve().parents[2]
    folder = root / "registration/connectivity/180709230"
    output = folder / "comparison"
    manifest = json.loads((folder / "web/manifest.json").read_text(encoding="utf-8"))
    resolution = int(manifest["resolution_um"])
    volume_resolution = int(manifest["volume_resolution_um"])
    records = fetch_unionizes(180709230, output / "allen_unionizes.json")
    catalogue = json.loads((root / "registration/resources/connectivity_experiments.json").read_text(encoding="utf-8"))
    experiment = next(row for row in catalogue["results"] if row["id"] == 180709230)
    point = np.asarray(experiment["injectionCoordinatesUm"], dtype=float)
    reference = next(row for row in records if row["structure_id"] == 997
                     and row["hemisphere_id"] == 2 and row["is_injection"])
    official_point = [reference[f"max_voxel_{axis}"] for axis in "xyz"]
    assert np.array_equal(point, official_point), "Marker differs from official maximum voxel"
    injection, header = nrrd.read(folder / f"raw/injection_density_{resolution}.nrrd")
    annotation = nrrd.read(root / f"registration/resources/annotation_{resolution}.nrrd")[0]
    mask = nrrd.read(folder / f"raw/data_mask_{resolution}.nrrd")[0] > 0
    spacing = np.linalg.norm(header["space directions"], axis=1)
    index = np.rint(point / spacing).astype(int)
    mirrored_index = index.copy()
    mirrored_index[2] = injection.shape[2] - 1 - index[2]
    direct_signal = float(injection[tuple(index)])
    mirrored_signal = float(injection[tuple(mirrored_index)])
    assert direct_signal > .5 and direct_signal > mirrored_signal, "Marker not inside the expected injection"
    middle = injection.shape[2] // 2
    sums = [float(np.where(mask[:, :, part], injection[:, :, part], 0).sum(dtype=np.float64))
            for part in (slice(None, middle), slice(middle, None))]
    strength = injection_strength(injection, mask & (annotation > 0))
    expected_texture = np.transpose(downsample_strength(strength, resolution, volume_resolution), (2, 1, 0))
    expected_texture = (expected_texture * 255).astype(np.uint8)
    actual_texture = np.fromfile(folder / "web/volumes/injection.bin", dtype=np.uint8).reshape(expected_texture.shape)
    assert np.array_equal(expected_texture, actual_texture), "3D texture differs from source grid"
    pooled_index = index // max(1, volume_resolution // resolution)
    texture_signal = int(actual_texture[pooled_index[2], pooled_index[1], pooled_index[0]])
    assert texture_signal > 180, "GPU texture does not contain the injection at the marker"
    local_mm = point / 1000 - ATLAS_CENTER_MM
    world_mm = local_mm * [1, -1, -1]
    # No new volume is downloaded: this opposite-side control uses metadata only.
    left_id = 475616836
    left_records = fetch_unionizes(left_id, output / f"allen_unionizes_{left_id}.json")
    left = next(row for row in left_records if row["structure_id"] == 997
                and row["hemisphere_id"] == 1 and row["is_injection"])
    left_point = next(row for row in catalogue["results"] if row["id"] == left_id)["injectionCoordinatesUm"]
    assert left_point[2] < 5700 and left["max_voxel_z"] < 5700, "Opposite-side control failed"
    report = {
        "experiment_id": 180709230,
        "allen_injection_hemisphere": "right (hemisphere_id=2)",
        "official_maximum_and_site_marker_um": official_point,
        "raw_sample_index_ap_dv_ml": index.tolist(),
        "raw_injection_density_at_marker": direct_signal,
        "raw_injection_density_at_mirrored_location": mirrored_signal,
        "injection_signal_sum_low_high_ml": sums,
        "texture_exactly_matches_export_algorithm": True,
        "texture_injection_byte_at_marker": texture_signal,
        "marker_local_mm": local_mm.tolist(), "marker_world_mm": world_mm.tolist(),
        "left_control": {"experiment_id": left_id, "catalogue_point_um": left_point,
                         "official_left_maximum_um": [left[f"max_voxel_{axis}"] for axis in "xyz"]},
        "conclusion": "Allen low ML=left, high ML=right. Marker and injection texture agree without ML reflection. UI naming is checked by the frontend tests.",
        "scope": f"Cached {resolution}um grid and {volume_resolution}um texture, export bytes and metadata verified; no pixel-level GPU framebuffer validation. Camera is checked separately.",
    }
    (output / "orientation-verification.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
