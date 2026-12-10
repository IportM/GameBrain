"""Export open-boundary candidates for visual checking; never fill or modify a mesh."""
import argparse
import json
import re
from pathlib import Path

import numpy as np
import trimesh
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


def boundary_candidates(vertices, faces, max_candidates=8):
    vertices = np.asarray(vertices, dtype=np.float64)
    faces = np.asarray(faces, dtype=np.int64)
    if vertices.ndim != 2 or vertices.shape[1] != 3 or not np.isfinite(vertices).all():
        raise ValueError("Invalid mesh positions.")
    if faces.ndim != 2 or faces.shape[1] != 3 or np.any(faces < 0) or np.any(faces >= len(vertices)):
        raise ValueError("Invalid triangular faces.")
    # UV seams duplicate vertices in GLB. Weld exact positions for topology only;
    # do not round positions or bridge real gaps in the scan.
    points, remap = np.unique(vertices, axis=0, return_inverse=True)
    triangles = remap[faces]
    valid = (triangles[:, 0] != triangles[:, 1]) & (triangles[:, 1] != triangles[:, 2]) & (triangles[:, 0] != triangles[:, 2])
    topology = trimesh.Trimesh(vertices=points, faces=triangles[valid], process=False)
    counts = np.bincount(topology.edges_unique_inverse, minlength=len(topology.edges_unique))
    edges = topology.edges_unique[counts == 1]
    report = {"boundary_edges": len(edges), "nonmanifold_edges": int(np.count_nonzero(counts > 2)),
              "degenerate_faces": int(np.count_nonzero(~valid)), "components": 0, "candidates": []}
    if not len(edges):
        return report
    ids, local = np.unique(edges, return_inverse=True)
    local = local.reshape(-1, 2)
    graph = coo_matrix((np.ones(len(local)), (local[:, 0], local[:, 1])), shape=(len(ids), len(ids)))
    component_count, labels = connected_components(graph, directed=False)
    report["components"] = int(component_count)
    order = np.argsort(labels[local[:, 0]], kind="stable")
    groups = np.split(order, np.flatnonzero(np.diff(labels[local[order, 0]])) + 1)
    ranked = []
    for group in groups:
        component = edges[group]
        vertex_ids, degrees = np.unique(component, return_counts=True)
        coordinates = points[vertex_ids]
        centered = coordinates - coordinates.mean(axis=0)
        _, _, axes = np.linalg.svd(centered, full_matrices=False)
        projected = centered @ axes.T
        span = np.ptp(projected, axis=0)
        footprint = float(np.prod(span[:2])) if len(span) >= 2 else 0.0
        plane_rms = float(np.sqrt(np.mean(projected[:, 2] ** 2))) if projected.shape[1] == 3 else 0.0
        closed = len(vertex_ids) >= 3 and bool(np.all(degrees == 2))
        ranked.append((footprint, component, {"closed_loop": closed, "segments": len(component),
            "perimeter_source_units": float(np.linalg.norm(points[component[:, 1]] - points[component[:, 0]], axis=1).sum()),
            "plane_rms_source_units": plane_rms}))
    # Broad openings first, not tiny cracks with many edges. This is a ranking,
    # not an anatomical identification of the face against the board.
    exported_segments = 0
    for index, (_, component, metadata) in enumerate(sorted(ranked, key=lambda entry: entry[0], reverse=True)[:max_candidates]):
        exported_segments += len(component)
        if exported_segments > 200_000:
            raise ValueError("Boundary too large for inspection; review the mesh topology first.")
        report["candidates"].append({"id": index + 1, **metadata, "positions": points[component].reshape(-1).tolist()})
    return report


def inspect(directory: Path, stage: str, max_candidates=8):
    if not re.fullmatch(r"\d{2}[a-z]?", stage):
        raise ValueError("Invalid stage identifier.")
    folder = directory / "prepared" / ("pilot" if stage == "01" else f"stages/{stage}")
    return inspect_folder(folder, stage, max_candidates)


def inspect_folder(folder: Path, stage: str, max_candidates=64):
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf8"))
    source = folder / "model.glb"
    if manifest["stage"] != stage or source.stat().st_size != manifest["bytes"]:
        raise ValueError("Prepared model and manifest do not match.")
    print(f"[INFO] Reading full-quality stage {stage}", flush=True)
    scene = trimesh.load_scene(source, process=False)
    mesh = scene.to_geometry()
    if not isinstance(mesh, trimesh.Trimesh):
        raise ValueError("Expected a triangular surface.")
    print("[INFO] Inspecting exact geometric boundaries (UV seams excluded)", flush=True)
    report = boundary_candidates(mesh.vertices, mesh.faces, max_candidates=max_candidates)
    report.update(version=1, stage=stage, model_bytes=manifest["bytes"], texture_sha256=manifest["texture_sha256"],
                  units="unspecified", filled=False)
    target = folder / "boundary.json"
    temporary = target.with_suffix(".json.part")
    temporary.write_text(json.dumps(report, separators=(",", ":"), allow_nan=False), encoding="utf8")
    temporary.replace(target)
    print(f"[OK] {report['components']} boundary components; {len(report['candidates'])} candidates exported", flush=True)
    print("[OK] No geometry or texture modified. Reload the site to inspect candidates.", flush=True)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mesh-dir", type=Path, required=True)
    parser.add_argument("--stage", default="01")
    parser.add_argument("--max-candidates", type=int, default=8, choices=range(1, 65))
    args = parser.parse_args()
    inspect(args.mesh_dir, args.stage, args.max_candidates)
