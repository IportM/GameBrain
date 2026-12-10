"""Close all visually approved openings, without a reference-shape filter."""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

import networkx as nx
import numpy as np

from prepare_dissection_closure import cap_surface, save_closure
from prepare_dissection_closure_series import current_report, write_json
from inspect_dissection_boundary import inspect_folder


def close_candidate(candidate):
    coordinates = np.asarray(candidate["positions"], dtype=float).reshape(-1, 3)
    if not np.isfinite(coordinates).all():
        raise ValueError("Invalid contour positions")
    points, inverse = np.unique(coordinates, axis=0, return_inverse=True)
    if len(points) < 3 or np.linalg.matrix_rank(points - points.mean(axis=0)) < 2:
        return None  # Isolated edges have no surface area to fill.
    graph = nx.Graph()
    graph.add_edges_from(inverse.reshape(-1, 2).tolist())
    if not nx.is_connected(graph):
        raise ValueError("Disconnected boundary candidate")
    if max(dict(graph.degree()).values()) <= 2:
        return cap_surface(candidate, max_tilt=75, allow_open=True, projection_steps=64)
    # Split loops that touch at a junction without inventing a route through it.
    parts = []
    for edges in nx.biconnected_component_edges(graph):
        edges = list(edges)
        if len(edges) < 3:
            raise ValueError("Branched contour contains an unresolved open path")
        part = {"id": candidate["id"], "positions": points[np.asarray(edges)].reshape(-1).tolist()}
        parts.append(cap_surface(part, max_tilt=75, projection_steps=64))
    if not parts:
        raise ValueError("No closed loop found")
    combined = {"candidate_id": candidate["id"], "positions": [], "indices": [], "bridged_gap_source_units": 0, "parts": len(parts)}
    for part in parts:
        offset = len(combined["positions"]) // 3
        combined["positions"].extend(part["positions"])
        combined["indices"].extend(index + offset for index in part["indices"])
        combined["bridged_gap_source_units"] += part["bridged_gap_source_units"]
    return combined


def prepare_folder(folder, stage):
    """Prepare display-only caps for an import; leave model and texture bytes untouched."""
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf8"))
    report = inspect_folder(folder, stage, max_candidates=64)
    surfaces, unresolved = [], []
    vertices = indices = 0
    for candidate in report["candidates"]:
        try:
            surface = close_candidate(candidate)
            if surface is None:
                continue
            count, index_count = len(surface["positions"]) // 3, len(surface["indices"])
            if vertices + count > 200_000 or indices + index_count > 1_200_000:
                raise ValueError("Visual closure exceeds viewer geometry limits")
            vertices += count
            indices += index_count
            surfaces.append(surface)
        except ValueError as error:
            unresolved.append({"candidate_id": candidate["id"], "reason": str(error)})
    if report["components"] > len(report["candidates"]):
        unresolved.append({"reason": "More than 64 contours; additional openings require review"})
    if surfaces:
        save_closure(folder, stage, manifest, (folder / "boundary.json").read_bytes(), surfaces)
    summary = {"status": "partial" if unresolved else "prepared" if surfaces else "none",
               "closed": len(surfaces), "unresolved": unresolved}
    manifest["visual_closure"] = summary
    write_json(folder / "manifest.json", manifest)
    print(f"[INFO] Epoch {stage}: {len(surfaces)} visual caps; {len(unresolved)} unresolved contours. Review before use.", flush=True)
    return summary


def prepare_all(directory):
    folders = [directory / "prepared/pilot"]
    stages = directory / "prepared/stages"
    if stages.exists():
        folders += sorted(path for path in stages.iterdir() if path.is_dir() and re.fullmatch(r"\d{2}[a-z]?", path.name) and path.name != "01")
    summary = {"mode": "all-visually-approved-openings", "stages": []}
    for folder in folders:
        if not (folder / "manifest.json").exists():
            continue
        stage = "01" if folder.name == "pilot" else folder.name
        item = {"stage": stage, "status": "running", "closed": [], "ignored_no_area": [], "unresolved": []}
        summary["stages"].append(item)
        try:
            manifest = json.loads((folder / "manifest.json").read_text(encoding="utf8"))
            if manifest["stage"] != stage or (folder / "model.glb").stat().st_size != manifest["bytes"]:
                raise ValueError("Prepared model does not match its manifest")
            boundary_path = folder / "boundary.json"
            boundary = json.loads(boundary_path.read_text(encoding="utf8")) if boundary_path.exists() else None
            if (boundary is None or boundary.get("version") != 1 or boundary.get("filled") is not False
                or not current_report(boundary, manifest, stage) or boundary.get("components", 0) > len(boundary["candidates"])):
                print(f"[INFO] Stage {stage}: analysing all boundary components", flush=True)
                subprocess.run([sys.executable, str(Path(__file__).with_name("inspect_dissection_boundary.py")),
                                "--mesh-dir", str(directory.resolve()), "--stage", stage, "--max-candidates", "64"], check=True)
                boundary = json.loads(boundary_path.read_text(encoding="utf8"))
            if boundary.get("components", 0) > len(boundary["candidates"]):
                raise ValueError("More than 64 boundaries: inspect this stage separately")
            previous_path = folder / "closure.json"
            previous = json.loads(previous_path.read_text(encoding="utf8")) if previous_path.exists() else {}
            previous_surfaces = {surface["candidate_id"]: surface for surface in previous.get("surfaces", [])} if current_report(previous, manifest, stage) else {}
            surfaces = []
            for candidate in boundary["candidates"]:
                identifier = candidate["id"]
                try:
                    surface = close_candidate(candidate)
                    if surface is None:
                        item["ignored_no_area"].append(identifier)
                    else:
                        surfaces.append(surface)
                        item["closed"].append(identifier)
                except ValueError as error:
                    item["unresolved"].append({"candidate_id": identifier, "reason": str(error)})
                    # A failed new attempt must not remove an existing valid cap.
                    if identifier in previous_surfaces:
                        surfaces.append(previous_surfaces[identifier])
            if surfaces:
                save_closure(folder, stage, manifest, boundary_path.read_bytes(), surfaces)
            item["status"] = "partial" if item["unresolved"] else "prepared"
            print(f"[{'REVIEW' if item['unresolved'] else 'OK'}] Stage {stage}: {len(item['closed'])} contours closed; {len(item['ignored_no_area'])} zero-area fragments ignored; {len(item['unresolved'])} unresolved", flush=True)
        except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
            item.update(status="error", reason=str(error))
            print(f"[ERROR] Stage {stage}: {error}", flush=True)
        finally:
            write_json(directory / "prepared/closure-all-report.json", summary)
    counts = {status: sum(item["status"] == status for item in summary["stages"]) for status in ("prepared", "partial", "error")}
    print(f"[DONE] {counts['prepared']} stages prepared; {counts['partial']} partial; {counts['error']} errors", flush=True)
    print(f"[INFO] Report: {directory / 'prepared/closure-all-report.json'}", flush=True)
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--mesh-dir", type=Path)
    group.add_argument("--folder", type=Path)
    parser.add_argument("--stage")
    args = parser.parse_args()
    if args.folder:
        if not args.stage or not re.fullmatch(r"\d{2}[a-z]?", args.stage):
            parser.error("A valid --stage is required with --folder")
        prepare_folder(args.folder, args.stage)
        raise SystemExit(0)
    result = prepare_all(args.mesh_dir)
    raise SystemExit(any(item["status"] == "error" for item in result["stages"]))
