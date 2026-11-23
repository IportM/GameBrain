#!/usr/bin/env python3
"""Diagnostic only: compare raw site grids with official Allen unionization."""
from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path
import urllib.parse
import urllib.request

import nrrd
import numpy as np


def fetch_unionizes(experiment_id: int, destination: Path) -> list[dict]:
    if destination.exists():
        payload = json.loads(destination.read_text(encoding="utf-8"))
    else:
        query = urllib.parse.urlencode({
            "criteria": f"[section_data_set_id$eq{experiment_id}]",
            "num_rows": "all",
        })
        request = urllib.request.Request(
            "https://api.brain-map.org/api/v2/data/ProjectionStructureUnionize/query.json?" + query,
            headers={"User-Agent": "GameBrain/0.1", "Accept": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=60) as response:
            payload = json.load(response)
    if payload.get("success") is not True or not isinstance(payload.get("msg"), list):
        raise ValueError("Invalid Allen unionization response")
    rows = payload["msg"]
    if not rows or len(rows) != int(payload.get("total_rows", len(rows))):
        raise ValueError("Incomplete Allen unionization response")
    if any(int(row["section_data_set_id"]) != experiment_id for row in rows):
        raise ValueError("Allen response belongs to another experiment")
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(payload), encoding="utf-8")
    return rows


def aggregate_grid(annotation, signal, valid, structures, voxel_mm3):
    """Aggregate direct labels into ancestors, keeping low/high ML explicit."""
    if annotation.shape != signal.shape or signal.shape != valid.shape:
        raise ValueError("Annotation, signal and validity grids must have identical shapes")
    if signal.ndim != 3 or signal.shape[2] % 2:
        raise ValueError("Expected an even-sized AP/DV/ML grid")
    labels, inverse = np.unique(annotation, return_inverse=True)
    inverse = inverse.reshape(annotation.shape)
    tree = {int(item["id"]): item for item in structures}
    result = {}
    middle = signal.shape[2] // 2
    for half, section in (("low_ml", slice(None, middle)), ("high_ml", slice(middle, None))):
        weights = np.where(valid[:, :, section], signal[:, :, section], 0)
        if not np.all(np.isfinite(weights)) or np.any(weights < 0):
            raise ValueError("Invalid signal in valid voxels")
        sums = np.bincount(inverse[:, :, section].ravel(), weights=weights.ravel(), minlength=len(labels))
        for label, value in zip(labels, sums):
            if label == 0:
                continue
            if int(label) not in tree:
                raise ValueError(f"Unknown annotation label: {label}")
            for ancestor in tree[int(label)]["structure_id_path"]:
                key = (int(ancestor), half)
                result[key] = result.get(key, 0.0) + float(value) * voxel_mm3
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--experiment-id", type=int, required=True)
    args = parser.parse_args()
    if args.experiment_id <= 0:
        parser.error("Experiment ID must be positive")
    root = Path(__file__).resolve().parents[2]
    folder = root / "registration/connectivity" / str(args.experiment_id)
    manifest = json.loads((folder / "web/manifest.json").read_text(encoding="utf-8"))
    resolution = int(manifest["resolution_um"])
    structures = json.loads((root / "registration/resources/structures.json").read_text(encoding="utf-8"))
    annotation, annotation_header = nrrd.read(root / f"registration/resources/annotation_{resolution}.nrrd")
    grids = {}
    for name in ("projection_density", "injection_density", "data_mask"):
        grids[name], header = nrrd.read(folder / "raw" / f"{name}_{resolution}.nrrd")
        # Matching shapes alone do not establish spatial correspondence.
        for field in ("space directions", "space origin"):
            if field not in header or field not in annotation_header or not np.allclose(header[field], annotation_header[field]):
                raise ValueError(f"Different NRRD geometry: {name}, {field}")
    valid = (grids["data_mask"] > 0) & (annotation > 0)
    voxel_mm3 = (resolution / 1000) ** 3
    projection = aggregate_grid(annotation, grids["projection_density"], valid, structures, voxel_mm3)
    injection = aggregate_grid(annotation, grids["injection_density"], valid, structures, voxel_mm3)
    output = folder / "comparison"
    official = fetch_unionizes(args.experiment_id, output / "allen_unionizes.json")
    indexed = {}
    for row in official:
        key = (int(row["structure_id"]), int(row["hemisphere_id"]), bool(row["is_injection"]))
        if key in indexed:
            raise ValueError(f"Duplicate Allen record: {key}")
        indexed[key] = float(row["projection_volume"])
    fields = ["experiment_id", "structure_id", "acronym", "region", "hemisphere",
              "site_ml_half", "allen_noninjection_projection_mm3", "allen_injection_signal_mm3",
              "allen_total_signal_mm3", "site_raw_projection_mm3", "site_raw_injection_mm3",
              "site_swapped_projection_mm3", "difference_mm3", "swapped_difference_mm3"]
    rows = []
    for structure in structures:
        sid = int(structure["id"])
        for hid, hemisphere, half, opposite in ((1, "left", "low_ml", "high_ml"), (2, "right", "high_ml", "low_ml")):
            noninj = indexed.get((sid, hid, False))
            inj = indexed.get((sid, hid, True))
            if noninj is None and inj is None:
                continue
            total = (noninj or 0) + (inj or 0)
            site = projection.get((sid, half), 0)
            swapped = projection.get((sid, opposite), 0)
            rows.append(dict(zip(fields, [args.experiment_id, sid, structure["acronym"], structure["name"],
                hemisphere, half, noninj, inj, total, site, injection.get((sid, half), 0), swapped,
                site - total, swapped - total])))
    with (output / "hemisphere-comparison.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fields, delimiter=";")
        writer.writeheader()
        writer.writerows(rows)
    notes = {
        "experiment_id": args.experiment_id, "resolution_um": resolution,
        "method": "Sum of raw density times voxel volume, data_mask>0 and annotation>0; descendants included.",
        "site_convention": "Corrected UI: low ML=left, high ML=right. Swapped columns reproduce the former incorrect assignment.",
        "allen_hemisphere_ids": {"1": "left", "2": "right"},
        "limitations": [
            "Diagnostic approximation: official unionization and the 50um CCF2017 grid may differ in sampling and annotation version.",
            "No display threshold, log transform, clipping or 3D pooling is used.",
            "Official noninjection and injection signal volumes are added for comparison with the full projection density grid.",
            "Injection signal volume is not anatomical injection-site volume (which requires injection_fraction).",
            "Parent and child rows overlap: do not sum the entire CSV.",
            "This tests hemisphere naming in the grids, not the camera transform or marker placement.",
        ],
        "sources": [
            "https://allensdk.readthedocs.io/en/latest/_static/examples/nb/reference_space.html",
            "https://allensdk.readthedocs.io/en/latest/_modules/allensdk/core/mouse_connectivity_cache.html",
        ],
    }
    (output / "method.json").write_text(json.dumps(notes, indent=2), encoding="utf-8")
    for row in rows:
        if row["acronym"] in ("grey", "ORBl"):
            print(f"{row['acronym']} {row['hemisphere']}: Allen total={row['allen_total_signal_mm3']:.5f}; "
                  f"site={row['site_raw_projection_mm3']:.5f}; swapped={row['site_swapped_projection_mm3']:.5f}")
    print(f"[OK] {len(rows)} rows: {output / 'hemisphere-comparison.csv'}")


if __name__ == "__main__":
    main()
