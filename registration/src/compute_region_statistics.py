import argparse
import json
from pathlib import Path

import numpy as np
from region_statistics import load_measurement_grid, sampled_values, summarize


def main() -> None:
    root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description="Statistiques d'une modalité dans une région Allen")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--labels", type=Path, required=True)
    parser.add_argument("--region-id", type=int, required=True)
    parser.add_argument("--include-zeros", action="store_true")
    parser.add_argument(
        "--structures",
        type=Path,
        default=root / "registration" / "resources" / "structures.json",
    )
    args = parser.parse_args()

    structures = json.loads(args.structures.resolve().read_text(encoding="utf-8"))
    structure = next((item for item in structures if int(item["id"]) == args.region_id), None)
    if structure is None:
        raise ValueError(f"Structure Allen inconnue : {args.region_id}")
    descendants = np.asarray([
        int(item["id"])
        for item in structures
        if args.region_id in [int(value) for value in item["structure_id_path"]]
    ], dtype=np.int32)

    data, labels, voxel_volume_mm3 = load_measurement_grid(args.input, args.labels)
    region_mask = np.isin(labels, descendants)
    region_values = data[region_mask]
    usable = sampled_values(region_values, args.include_zeros)
    result = {
        "region_id": args.region_id,
        "region_name": str(structure["name"]),
        "region_acronym": str(structure["acronym"]),
        "descendant_count": int(descendants.size),
        "region_voxels": int(region_values.size),
        "valid_voxels": int(usable.size),
        "excluded_voxels": int(region_values.size - usable.size),
        "voxel_volume_mm3": voxel_volume_mm3,
        "sampled_volume_mm3": usable.size * voxel_volume_mm3 if voxel_volume_mm3 is not None else None,
        "zero_policy": "included" if args.include_zeros else "excluded",
        "statistics": summarize(usable),
    }
    print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
