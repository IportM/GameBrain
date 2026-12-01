"""Create separate cosmetic caps for manually approved boundary candidates."""
import argparse
import hashlib
import json
import re
from pathlib import Path

import mapbox_earcut
import numpy as np
from shapely.geometry import Polygon
from shapely.validation import explain_validity


def ordered_contour(positions, allow_open=False):
    segments = np.asarray(positions, dtype=np.float64).reshape(-1, 2, 3)
    if not len(segments) or not np.isfinite(segments).all():
        raise ValueError("Invalid contour coordinates.")
    points, inverse = np.unique(segments.reshape(-1, 3), axis=0, return_inverse=True)
    edges = inverse.reshape(-1, 2)
    adjacency = [[] for _ in points]
    for a, b in edges:
        if a == b or b in adjacency[a]:
            raise ValueError("Degenerate or duplicate contour edge.")
        adjacency[a].append(int(b)); adjacency[b].append(int(a))
    degrees = np.array([len(neighbours) for neighbours in adjacency])
    ends = np.flatnonzero(degrees == 1)
    if np.any(degrees > 2) or len(ends) not in (0, 2) or len(points) < 3:
        raise ValueError("Contour is branched; manual repair is required.")
    gap = 0.0
    if len(ends):
        gap = float(np.linalg.norm(points[ends[0]] - points[ends[1]]))
        median = np.median(np.linalg.norm(segments[:, 1] - segments[:, 0], axis=1))
        if not allow_open and gap > min(float(median) * 3, float(np.ptp(points, axis=0).max()) * 0.002):
            raise ValueError("Contour gap is too large to bridge automatically.")
    order, visited = [], set()
    current = int(ends[0]) if len(ends) else 0
    while current not in visited:
        visited.add(current); order.append(current)
        neighbours = [index for index in adjacency[current] if index not in visited]
        if not neighbours:
            break
        current = neighbours[0]
    if len(order) != len(points):
        raise ValueError("Contour contains multiple disconnected loops.")
    return points[order], gap


def cap_surface(candidate, max_tilt=30, allow_open=False, projection_steps=16):
    points, gap = ordered_contour(candidate["positions"], allow_open=allow_open)
    centered = points - points.mean(axis=0)
    _, _, axes = np.linalg.svd(centered, full_matrices=False)
    projected = np.ascontiguousarray(centered @ axes[:2].T)
    polygon = Polygon(projected)
    # A non-planar scan rim can overlap in its best-fit projection. Try nearby
    # viewing planes, never changing the actual 3D rim or repairing it by a hull.
    tilt = 0
    if not polygon.is_valid or polygon.area <= 0:
        for angle in (5, 10, 15, 20, 30, 45, 60, 75):
            if angle > max_tilt:
                break
            for phi in np.linspace(0, 2 * np.pi, projection_steps, endpoint=False):
                theta = np.deg2rad(angle)
                normal = axes[2] * np.cos(theta) + (axes[0] * np.cos(phi) + axes[1] * np.sin(phi)) * np.sin(theta)
                u = np.cross(normal, axes[0] if abs(normal @ axes[0]) < 0.9 else axes[1])
                u /= np.linalg.norm(u)
                v = np.cross(normal, u)
                attempt = np.ascontiguousarray(centered @ np.stack([u, v]).T)
                shape = Polygon(attempt)
                if shape.is_valid and shape.area > 0:
                    projected, polygon, tilt = attempt, shape, angle
                    break
            if tilt:
                break
    if not polygon.is_valid or polygon.area <= 0:
        raise ValueError(f"Contour {candidate['id']} cannot be projected safely: {explain_validity(polygon)}")
    indices = mapbox_earcut.triangulate_float64(projected, np.array([len(points)], dtype=np.uint32)).reshape(-1, 3)
    triangles = projected[indices]
    cross = (triangles[:, 1, 0] - triangles[:, 0, 0]) * (triangles[:, 2, 1] - triangles[:, 0, 1]) - (triangles[:, 1, 1] - triangles[:, 0, 1]) * (triangles[:, 2, 0] - triangles[:, 0, 0])
    if not len(indices) or not np.isclose(np.abs(cross).sum() / 2, polygon.area, rtol=1e-7, atol=polygon.area * 1e-9):
        raise ValueError("Cap triangulation does not cover the approved contour.")
    edges = np.sort(np.concatenate([indices[:, [0, 1]], indices[:, [1, 2]], indices[:, [2, 0]]]), axis=1)
    unique, counts = np.unique(edges, axis=0, return_counts=True)
    expected = {tuple(sorted((index, (index + 1) % len(points)))) for index in range(len(points))}
    if np.any(counts > 2) or set(map(tuple, unique[counts == 1])) != expected:
        raise ValueError("Cap triangulation does not preserve every original rim edge.")
    return {"candidate_id": candidate["id"], "positions": points.reshape(-1).tolist(), "indices": indices.reshape(-1).tolist(),
            "bridged_gap_source_units": gap, "projection_tilt_degrees": tilt}


def prepare(directory: Path, stage: str, candidate_ids):
    if not re.fullmatch(r"\d{2}[a-z]?", stage):
        raise ValueError("Invalid stage identifier.")
    if not candidate_ids or len(set(candidate_ids)) != len(candidate_ids):
        raise ValueError("Select distinct approved candidates.")
    folder = directory / "prepared" / ("pilot" if stage == "01" else f"stages/{stage}")
    source = folder / "boundary.json"
    boundary_bytes = source.read_bytes()
    report = json.loads(boundary_bytes)
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf8"))
    if (report.get("version") != 1 or report.get("filled") is not False or report["stage"] != stage
        or report["model_bytes"] != manifest["bytes"] or report["texture_sha256"] != manifest["texture_sha256"]
        or (folder / "model.glb").stat().st_size != manifest["bytes"]):
        raise ValueError("Boundary report does not match the prepared model.")
    candidates = {candidate["id"]: candidate for candidate in report["candidates"]}
    if any(index not in candidates for index in candidate_ids):
        raise ValueError("Unknown boundary candidate.")
    surfaces = [cap_surface(candidates[index]) for index in candidate_ids]
    return save_closure(folder, stage, manifest, boundary_bytes, surfaces)


def save_closure(folder, stage, manifest, boundary_bytes, surfaces):
    result = {"version": 1, "kind": "visual-closure", "display_only": True, "stage": stage,
              "model_bytes": manifest["bytes"], "texture_sha256": manifest["texture_sha256"],
              "boundary_sha256": hashlib.sha256(boundary_bytes).hexdigest(), "surfaces": surfaces}
    target = folder / "closure.json"
    temporary = target.with_suffix(".json.part")
    temporary.write_text(json.dumps(result, separators=(",", ":"), allow_nan=False), encoding="utf8")
    temporary.replace(target)
    for surface in surfaces:
        print(f"[OK] Candidate {surface['candidate_id']}: {len(surface['indices']) // 3} cap triangles; bridged gap {surface['bridged_gap_source_units']:.7g} source units", flush=True)
    print("[OK] Separate visual closure saved. Original models, textures and boundary report unchanged.", flush=True)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mesh-dir", type=Path, required=True)
    parser.add_argument("--stage", default="01")
    parser.add_argument("--candidates", nargs="+", type=int, required=True)
    args = parser.parse_args()
    prepare(args.mesh_dir, args.stage, args.candidates)
