"""Prepare intact BraDiPho bundle surfaces and optional visual navigation previews."""
import argparse
import hashlib
import json
from pathlib import Path
import re

import numpy as np
import trimesh
from trimesh.exchange.gltf import export_glb
from bradipho_specimens import SPECIMENS, specimen_identity

COLLECTIONS = ("AG", "HCP842", "SCIL", "SLS")
MAX_BYTES = 512 * 1024 ** 2
PREVIEW_VERSION = 3


def sources(root, specimen="01"):
    prefix, _, _ = specimen_identity(specimen)
    pattern = re.compile(re.escape(prefix) + r"_(AG|HCP842|SCIL|SLS)_tractography_([A-Za-z0-9_-]+)\.ply")
    result = {}
    for path in root.rglob(f"{prefix}_*_tractography_*.ply"):
        match = pattern.fullmatch(path.name)
        if not match:
            continue
        key = (match[1], match[2])
        if key in result:
            raise ValueError(f"Duplicate bundle surface: {path.name}")
        result[key] = path
    return result


def write_json(path, value):
    pending = path.with_suffix(path.suffix + ".part")
    pending.write_text(json.dumps(value, indent=2), encoding="utf8")
    pending.replace(path)


def navigation_preview(mesh, target):
    import pymeshlab
    colors = np.asarray(mesh.visual.vertex_colors)
    if len(mesh.faces) <= target:
        return mesh.copy()
    print(f"[INFO] Simplifying navigation preview to approximately {target:,} triangles", flush=True)
    meshes = pymeshlab.MeshSet()
    meshes.add_mesh(pymeshlab.Mesh(vertex_matrix=np.asarray(mesh.vertices), face_matrix=np.asarray(mesh.faces)))
    # Locking boundary vertices prevents any reduction on thin open ribbons.
    meshes.meshing_decimation_quadric_edge_collapse(targetfacenum=target, preserveboundary=False,
                                                   preservenormal=True, preservetopology=True, optimalplacement=False)
    meshes.meshing_remove_unreferenced_vertices()
    result = meshes.current_mesh()
    vertices, faces = result.vertex_matrix(), result.face_matrix()
    if not len(vertices) or not len(faces) or not np.isfinite(vertices).all():
        raise ValueError("Invalid preview geometry; full-resolution bundle was preserved")
    # Endpoint-only collapses prevent unstable quadric optima on thin ribbons.
    tolerance = max(float(np.max(np.ptp(mesh.vertices, axis=0))) * 1e-6, 1e-12)
    if np.any(vertices.min(axis=0) < mesh.bounds[0] - tolerance) or np.any(vertices.max(axis=0) > mesh.bounds[1] + tolerance):
        raise ValueError("Preview moved outside source bounds; full-resolution bundle was preserved")
    uniform = all(np.all(colors[i:i + 250_000] == colors[0]) for i in range(0, len(colors), 250_000))
    if uniform:
        preview_colors = np.broadcast_to(colors[0], (len(vertices), 4)).copy()
    else:
        from scipy.spatial import cKDTree
        # Display-only transfer: retain the exact RGBA of the nearest source vertex.
        _, indices = cKDTree(mesh.vertices).query(vertices, workers=2)
        preview_colors = colors[indices]
    return trimesh.Trimesh(vertices, faces, vertex_colors=preview_colors, process=False)


def prepare_bundle(path, output, collection, bundle, preview_triangles=None, specimen="01"):
    _, identity, hemisphere = specimen_identity(specimen)
    if collection not in COLLECTIONS or not re.fullmatch(r"[A-Za-z0-9_-]+", bundle):
        raise ValueError("Invalid collection or bundle identifier")
    with path.open("rb") as stream:
        fingerprint = hashlib.file_digest(stream, "sha256").hexdigest()
    previous = None
    valid_full = False
    try:
        previous = json.loads((output / "manifest.json").read_text(encoding="utf8"))
        if (previous.get("preparation_version") == 1 and previous.get("specimen") == identity and previous.get("source_sha256") == fingerprint
                and previous.get("collection") == collection and previous.get("bundle") == bundle
                and (output / "model.glb").stat().st_size == previous["bytes"]):
            valid_full = True
            preview = previous.get("preview", {})
            if preview_triangles is None or (preview.get("target_triangles") == preview_triangles
                    and preview.get("algorithm_version") == PREVIEW_VERSION
                    and preview.get("source_sha256") == fingerprint
                    and (output / "preview.glb").stat().st_size == preview.get("bytes")):
                print(f"[OK] Already prepared: {collection}/{bundle}", flush=True)
                return previous
        else:
            previous = None
    except (OSError, ValueError, KeyError):
        # A missing preview does not require re-encoding a valid full-resolution GLB.
        if not valid_full:
            previous = None
    print(f"[INFO] Reading {collection}/{bundle}", flush=True)
    mesh = trimesh.load(path, process=False, skip_materials=True)
    if not isinstance(mesh, trimesh.Trimesh) or not len(mesh.faces) or not len(mesh.vertices):
        raise ValueError("A source triangle surface is required")
    if not np.isfinite(mesh.vertices).all() or mesh.faces.min() < 0 or mesh.faces.max() >= len(mesh.vertices):
        raise ValueError("Invalid source geometry")
    if mesh.visual.kind != "vertex":
        raise ValueError("Source vertex colours are required; no palette will be invented")
    colors = np.asarray(mesh.visual.vertex_colors)
    if colors.shape != (len(mesh.vertices), 4):
        raise ValueError("Invalid source colours")
    # Trimesh's PLY parser retains the raw source arrays in metadata.
    mesh.metadata.clear()
    output.mkdir(parents=True, exist_ok=True)
    if previous is None:
        print(f"[INFO] Encoding {len(mesh.faces):,} triangles; source coordinates and RGBA retained", flush=True)
        data = export_glb(trimesh.Scene(mesh), include_normals=True)
        if len(data) > MAX_BYTES:
            raise ValueError("Bundle exceeds the 512 MiB viewer limit; source was not modified or simplified")
        report = dict(preparation_version=1, specimen=identity, hemisphere=hemisphere, collection=collection, bundle=bundle,
                  source_file=path.name, source_sha256=fingerprint, bytes=len(data),
                  vertices=len(mesh.vertices), triangles=len(mesh.faces), bounds=mesh.bounds.tolist(),
                  coordinates="source-unchanged", colors="srgb8", geometry="triangle-surface", units="unspecified")
        pending = output / "model.glb.part"
        pending.write_bytes(data)
        pending.replace(output / "model.glb")
        write_json(output / "manifest.json", report)
        del data
    else:
        report = previous
        print("[OK] Full-resolution GLB retained unchanged", flush=True)
    if preview_triangles is not None:
        preview = navigation_preview(mesh, preview_triangles)
        data = export_glb(trimesh.Scene(preview), include_normals=True)
        if len(data) > MAX_BYTES:
            raise ValueError("Preview exceeds viewer limit; full-resolution bundle was preserved")
        pending = output / "preview.glb.part"
        pending.write_bytes(data)
        pending.replace(output / "preview.glb")
        report["preview"] = dict(bytes=len(data), vertices=len(preview.vertices), triangles=len(preview.faces),
                                 bounds=preview.bounds.tolist(), target_triangles=preview_triangles,
                                 source_sha256=fingerprint, simplified=len(preview.faces) < len(mesh.faces),
                                 method="quadric-edge-collapse", visual_only=True, algorithm_version=PREVIEW_VERSION)
        write_json(output / "manifest.json", report)
        if len(preview.faces) > preview_triangles:
            print(f"[WARN] Topology constraints retained {len(preview.faces):,} triangles; preview target was not reached", flush=True)
    print(f"[OK] Prepared {collection}/{bundle}", flush=True)
    return report


def prepare(root, collections=None, bundles=None, preview_triangles=None, specimen="01"):
    specimen_identity(specimen)
    if preview_triangles is not None and not 100 <= preview_triangles <= 500_000:
        raise ValueError("Preview target must be between 100 and 500,000 triangles")
    selected = [(key, path) for key, path in sorted(sources(root, specimen).items())
                if (not collections or key[0] in collections) and (not bundles or key[1] in bundles)]
    if not selected:
        raise ValueError("No matching extracted BraDiPho bundle surfaces found")
    for (collection, bundle), path in selected:
        prepare_bundle(path, root / "prepared" / f"spc-{specimen}" / "tractography" / collection / bundle, collection, bundle, preview_triangles, specimen)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2] / "Bradipho")
    parser.add_argument("--specimen", choices=list(SPECIMENS), default="01")
    parser.add_argument("--collection", nargs="+", choices=COLLECTIONS)
    parser.add_argument("--bundle", nargs="+")
    parser.add_argument("--preview-triangles", type=int, default=120_000)
    args = parser.parse_args()
    prepare(args.root.resolve(), args.collection, args.bundle, args.preview_triangles, args.specimen)
