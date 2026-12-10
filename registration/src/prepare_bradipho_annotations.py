"""Prepare BraDiPho annotation layers without projecting or inventing surface labels."""
import argparse
import hashlib
import json
from pathlib import Path
import re

import numpy as np
import trimesh
from trimesh.exchange.gltf import export_glb
from bradipho_surface_colors import SurfaceColors, surface_fingerprint
from bradipho_specimens import SPECIMENS, specimen_identity

ATLASES = {
    "manual_gyral": "Manual gyral annotations", "atlas_desikan-killiany": "Desikan-Killiany",
    "atlas_destrieux": "Destrieux", "atlas_brainnetome": "Brainnetome", "atlas_glasser": "Glasser",
    "atlas_brodmann": "Brodmann", "atlas_campbell": "Campbell", "atlas_economo": "Von Economo",
    "atlas_flechsig": "Flechsig", "atlas_kleist": "Kleist", "atlas_smith": "Smith",
    "manual_AG_bundle": "Manual AG bundles", "manual_SLS_bundle": "Manual SLS bundles",
    "atlas_desikan": "Desikan",
}
DEFAULT_POINT_BUDGET = 500_000


def spatial_representatives(vertices, limit):
    """One original point per spatial cell, then a bounded spatially ordered subset."""
    if limit < 1:
        raise ValueError("A positive display point budget is required.")
    if len(vertices) <= limit:
        return np.arange(len(vertices))
    low, high = vertices.min(axis=0), vertices.max(axis=0)
    span = float(np.max(high - low))
    if span <= 0:
        return np.array([0], dtype=np.int64)
    cell = span / np.sqrt(limit)
    keys = np.floor((vertices - low) / cell).astype(np.int32)
    _, indices = np.unique(keys, axis=0, return_index=True)
    if len(indices) > limit:
        # Select across occupied cells, not by the PLY's original point order.
        positions = np.floor((np.arange(limit) + .5) * len(indices) / limit).astype(np.int64)
        indices = indices[positions]
    return indices


def write_json(path, value):
    pending = path.with_suffix(path.suffix + ".part")
    pending.write_text(json.dumps(value, indent=2), encoding="utf8")
    pending.replace(path)


def annotation_sources(root, specimen="01"):
    prefix, _, _ = specimen_identity(specimen)
    pattern = re.compile(re.escape(prefix) + r"_epo-(\d{2})_(.+)_annotation_([A-Za-z0-9_-]+)\.ply")
    grouped = {}
    for path in root.rglob(f"{prefix}_epo-*_annotation_*.ply"):
        match = pattern.fullmatch(path.name)
        if not match or match[2] not in ATLASES or match[1] == "00":
            continue
        key = (match[2], match[1])
        entries = grouped.setdefault(key, {})
        if match[3] in entries:
            raise ValueError(f"Duplicate annotation: {path.name}")
        entries[match[3]] = path
    if not grouped:
        raise ValueError(f"No extracted BraDiPho {specimen} annotation PLY files found under Bradipho.")
    return grouped


def prepare_layer(entries, output, atlas, epoch, ids, point_budget=DEFAULT_POINT_BUDGET, surface_source=None, specimen="01"):
    _, identity, hemisphere = specimen_identity(specimen)
    if point_budget < len(entries):
        raise ValueError("The display budget must allow at least one point per source region.")
    provenance = []
    for label, path in sorted(entries.items()):
        with path.open("rb") as stream:
            provenance.append({"label": label, "file": path.name, "sha256": hashlib.file_digest(stream, "sha256").hexdigest()})
    fingerprint = hashlib.sha256(json.dumps(provenance, sort_keys=True).encode()).hexdigest()
    source_surface_hash = surface_fingerprint(surface_source)
    source_file_hash = json.loads(surface_source.with_name("manifest.json").read_text(encoding="utf8")).get("source_sha256") if source_surface_hash else None
    try:
        previous = json.loads((output / "manifest.json").read_text(encoding="utf8"))
        if previous.get("specimen") == identity and previous.get("preparation_version") == 4 and previous.get("sampling", {}).get("point_budget") == point_budget and previous.get("source_sha256") == fingerprint and previous.get("surface_source_sha256") == source_surface_hash and previous.get("surface_file_sha256") == source_file_hash and previous.get("region_ids") == ids and (output / "model.glb").stat().st_size == previous["bytes"] and (not previous.get("surface") or (output / "surface.glb").stat().st_size == previous["surface"]["bytes"]):
            print(f"[OK] Already prepared: {atlas} epoch {epoch}", flush=True)
            return previous
    except (OSError, ValueError, KeyError):
        pass
    scene = trimesh.Scene()
    regions = []
    source_points = display_points = 0
    per_region = point_budget // len(entries)
    surface_colors = SurfaceColors(surface_source) if source_surface_hash else None
    for label, path in sorted(entries.items()):
        geometry = trimesh.load(path, process=False, skip_materials=True)
        if not isinstance(geometry, (trimesh.Trimesh, trimesh.points.PointCloud)):
            raise ValueError(f"Unsupported annotation geometry: {path.name}")
        if not len(geometry.vertices) or not np.isfinite(geometry.vertices).all():
            raise ValueError(f"Invalid annotation positions: {path.name}")
        colors = np.asarray(geometry.visual.vertex_colors if isinstance(geometry, trimesh.Trimesh) else geometry.colors)
        if colors.shape[0] != len(geometry.vertices) or colors.shape[1] < 3:
            raise ValueError(f"Missing annotation colours: {path.name}")
        original_count = len(geometry.vertices)
        source_points += original_count
        rgb = colors[0, :3].copy()
        identifier = ids[label]
        if surface_colors is not None and isinstance(geometry, trimesh.points.PointCloud):
            surface_colors.add(geometry.vertices, identifier, colors)
        # Clear parser buffers; no source metadata is needed in each GPU primitive.
        geometry.metadata.clear()
        if isinstance(geometry, trimesh.points.PointCloud) and original_count > per_region:
            indices = spatial_representatives(geometry.vertices, per_region)
            geometry = trimesh.points.PointCloud(vertices=np.asarray(geometry.vertices)[indices], colors=colors[indices])
            print(f"[INFO] {label}: {original_count:,} source points -> {len(indices):,} display points", flush=True)
        # Do not keep full source colour arrays alive while subsequent regions load.
        del colors
        display_points += len(geometry.vertices)
        geometry.metadata["bradipho_region_id"] = identifier
        scene.add_geometry(geometry, node_name=f"region_{identifier}", geom_name=f"region_{identifier}")
        regions.append({"id": identifier, "source_label": label, "name": f"Region {label}" if label.isdigit() else label,
                        "acronym": label, "color": "#" + "".join(f"{int(c):02x}" for c in rgb),
                        "points": len(geometry.vertices), "source_points": original_count,
                        "triangles": len(geometry.faces) if isinstance(geometry, trimesh.Trimesh) else 0})
    glb = export_glb(scene)
    if len(glb) > 256 * 1024 ** 2:
        raise ValueError(f"Annotation layer too large for this viewer: {atlas} epoch {epoch}")
    output.mkdir(parents=True, exist_ok=True)
    pending = output / "model.glb.part"
    pending.write_bytes(glb); pending.replace(output / "model.glb")
    surface = surface_colors.export(output, regions) if surface_colors is not None else None
    report = {"preparation_version": 4, "specimen": identity, "hemisphere": hemisphere, "atlas": atlas, "atlas_name": ATLASES[atlas], "epoch": epoch,
              "legend_color_role": "first-source-sample-only",
              "surface": surface, "surface_source_sha256": source_surface_hash, "surface_file_sha256": source_file_hash,
              "source_sha256": fingerprint, "sources": provenance, "region_ids": ids, "regions": regions,
              "bytes": len(glb), "bounds": scene.bounds.tolist(), "coordinates": "source-unchanged", "colors": "srgb8",
              "representation": "source-point-preview-and-original-surfaces", "names": "source-file-labels",
              "sampling": {"method": "voxel-grid-source-representatives", "point_budget": point_budget,
                           "source_points": source_points, "display_points": display_points}}
    write_json(output / "manifest.json", report)
    print(f"[OK] {atlas} epoch {epoch}: {len(regions)} regions, {len(glb) / 1e6:.1f} MB", flush=True)
    return report


def prepare_annotations(root, only=None, point_budget=DEFAULT_POINT_BUDGET, epochs=None, specimen="01"):
    specimen_identity(specimen)
    grouped = annotation_sources(root, specimen)
    for atlas in only or ATLASES:
        keys = sorted(key for key in grouped if key[0] == atlas)
        labels = sorted({label for key in keys for label in grouped[key]})
        ids = {label: index + 1 for index, label in enumerate(labels)}
        for _, epoch in keys:
            if epochs is not None and epoch not in epochs:
                continue
            print(f"[INFO] Preparing {ATLASES[atlas]} / epoch {epoch}", flush=True)
            surface = root / "prepared" / f"spc-{specimen}" / ("pilot" if epoch == "01" else f"stages/{epoch}") / "model.glb"
            eligible = atlas.startswith("atlas_") or atlas == "manual_gyral"
            prepare_layer(grouped[(atlas, epoch)], root / "prepared" / f"spc-{specimen}" / "annotations" / atlas / epoch, atlas, epoch, ids, point_budget, surface if eligible else None, specimen)
    print("[OK] Annotation layers ready. Reload Dissection and choose an atlas.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2] / "Bradipho")
    parser.add_argument("--specimen", choices=list(SPECIMENS), default="01")
    parser.add_argument("--atlas", nargs="+", choices=list(ATLASES))
    parser.add_argument("--epoch", nargs="+", help="Prepare selected epochs only, e.g. --epoch 01")
    parser.add_argument("--point-budget", type=int, default=DEFAULT_POINT_BUDGET, help="Display budget for point-cloud annotations per layer (default: 500000). Original surfaces and files are unchanged.")
    args = parser.parse_args()
    if not 100 <= args.point_budget <= 2_000_000:
        parser.error("--point-budget must be between 100 and 2000000")
    if args.epoch and any(not re.fullmatch(r"(?:0[1-9]|[1-9]\d)", epoch) for epoch in args.epoch):
        parser.error("--epoch must contain two-digit epoch identifiers, e.g. 01")
    prepare_annotations(args.root.resolve(), args.atlas, args.point_budget, args.epoch, args.specimen)
