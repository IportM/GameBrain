import argparse
import csv
import json
import sys
from pathlib import Path

import numpy as np
from region_statistics import load_measurement_grid, sampled_values, summarize


def main() -> None:
    root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description="Exporte les statistiques régionales en CSV")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--labels", type=Path, required=True)
    parser.add_argument("--modality-name", required=True)
    parser.add_argument("--region-ids", required=True)
    parser.add_argument("--include-zeros", action="store_true")
    parser.add_argument(
        "--structures",
        type=Path,
        default=root / "registration" / "resources" / "structures.json",
    )
    args = parser.parse_args()

    structures = json.loads(args.structures.resolve().read_text(encoding="utf-8"))
    structures_by_id = {int(item["id"]): item for item in structures}
    requested = [int(value) for value in args.region_ids.split(",") if value.strip()]
    if not requested:
        raise ValueError("Aucune région sélectionnée")
    unknown = [region_id for region_id in requested if region_id not in structures_by_id]
    if unknown:
        raise ValueError(f"Structures Allen inconnues : {unknown[:5]}")

    data, labels, voxel_volume = load_measurement_grid(args.input, args.labels)

    flat_labels = labels.reshape(-1)
    flat_data = data.reshape(-1)
    order = np.argsort(flat_labels, kind="stable")
    sorted_labels = flat_labels[order]
    sorted_data = flat_data[order]
    unique, starts, counts = np.unique(sorted_labels, return_index=True, return_counts=True)
    all_counts: dict[int, int] = {}
    valid_values: dict[int, np.ndarray] = {}
    for label_id, start, count in zip(unique, starts, counts):
        numeric_id = int(label_id)
        if numeric_id <= 0:
            continue
        values = sorted_data[int(start):int(start + count)]
        all_counts[numeric_id] = int(count)
        valid_values[numeric_id] = sampled_values(values, args.include_zeros)

    descendants: dict[int, list[int]] = {region_id: [] for region_id in requested}
    requested_set = set(requested)
    for structure in structures:
        structure_id = int(structure["id"])
        for ancestor in structure["structure_id_path"]:
            ancestor_id = int(ancestor)
            if ancestor_id in requested_set:
                descendants[ancestor_id].append(structure_id)

    statistic_columns = ("mean", "std", "median", "min", "max", "p05", "p25", "p75", "p95")
    writer = csv.writer(
        sys.stdout,
        delimiter=";",
        lineterminator="\n",
        quoting=csv.QUOTE_ALL,
    )
    writer.writerow([
        "modality", "region_id", "acronym", "region", "descendant_count",
        "region_voxels", "valid_voxels", "excluded_voxels", "sampled_volume_mm3",
        *statistic_columns, "zero_policy",
    ])
    for region_id in requested:
        structure = structures_by_id[region_id]
        region_labels = descendants[region_id]
        region_voxels = sum(all_counts.get(label_id, 0) for label_id in region_labels)
        arrays = [valid_values[label_id] for label_id in region_labels if label_id in valid_values]
        values = np.concatenate(arrays) if arrays else np.empty(0, dtype=np.float32)
        row = [
            args.modality_name,
            region_id,
            structure["acronym"],
            structure["name"],
            len(region_labels),
            region_voxels,
            int(values.size),
            region_voxels - int(values.size),
            f"{values.size * voxel_volume:.9g}" if voxel_volume is not None else "n/a",
        ]
        statistics = summarize(values)
        row.extend(f"{statistics[key]:.9g}" if statistics is not None else "n/a" for key in statistic_columns)
        row.append("included" if args.include_zeros else "excluded")
        writer.writerow(row)


if __name__ == "__main__":
    main()
