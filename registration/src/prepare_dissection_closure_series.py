"""Extend manually approved visual closures using conservative geometric matching."""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

from prepare_dissection_closure import cap_surface, prepare


def stage_folder(directory, stage):
    if not re.fullmatch(r"\d{2}[a-z]?", stage):
        raise ValueError("Invalid stage identifier.")
    return directory / "prepared" / ("pilot" if stage == "01" else f"stages/{stage}")


def current_report(report, manifest, stage):
    return (report.get("stage") == stage and report.get("model_bytes") == manifest["bytes"]
            and report.get("texture_sha256") == manifest["texture_sha256"])


def contour_points(positions):
    points = np.asarray(positions, dtype=np.float64).reshape(-1, 3)
    if len(points) < 3 or not np.isfinite(points).all():
        raise ValueError("Invalid reference contour.")
    return np.unique(points, axis=0)


def match_candidates(reference_surfaces, candidates, threshold=0.03):
    # Relative distances are a conservative display heuristic, not anatomical
    # validation. Never register, move or copy a cap from the reference stage.
    targets = [(candidate["id"], contour_points(candidate["positions"])) for candidate in candidates]
    matches = []
    for reference in reference_surfaces:
        points = contour_points(reference["positions"])
        extent = float(np.ptp(points, axis=0).max())
        if extent <= 0:
            raise ValueError("Empty reference contour.")
        reference_tree = cKDTree(points)
        scores = []
        for identifier, target in targets:
            distance = max(float(np.percentile(reference_tree.query(target)[0], 95)),
                           float(np.percentile(cKDTree(target).query(points)[0], 95))) / extent
            scores.append((distance, identifier))
        scores.sort()
        entry = {"reference_candidate_id": reference["candidate_id"], "candidate_id": None, "reason": "No sufficiently close contour"}
        if scores and scores[0][0] <= threshold:
            entry["distance_relative"] = scores[0][0]
            if len(scores) > 1 and scores[1][0] - scores[0][0] < threshold / 4:
                entry["reason"] = "Several contours are geometrically ambiguous"
            else:
                entry.update(candidate_id=scores[0][1], reason="Geometric match; visual review required")
        matches.append(entry)
    for entry in matches:
        identifier = entry["candidate_id"]
        if identifier is not None and sum(match["candidate_id"] == identifier for match in matches) > 1:
            for match in matches:
                if match["candidate_id"] == identifier:
                    match.update(candidate_id=None, reason="Multiple reference openings match the same contour")
    return matches


def write_json(path, data):
    temporary = path.with_suffix(path.suffix + ".part")
    temporary.write_text(json.dumps(data, indent=2, allow_nan=False), encoding="utf8")
    temporary.replace(path)


def prepare_series(directory, reference_stage="01"):
    reference_folder = stage_folder(directory, reference_stage)
    reference_manifest = json.loads((reference_folder / "manifest.json").read_text(encoding="utf8"))
    reference = json.loads((reference_folder / "closure.json").read_text(encoding="utf8"))
    if (reference.get("version") != 1 or reference.get("kind") != "visual-closure" or reference.get("display_only") is not True
        or not current_report(reference, reference_manifest, reference_stage) or not reference.get("surfaces")
        or reference["boundary_sha256"] != hashlib.sha256((reference_folder / "boundary.json").read_bytes()).hexdigest()
        or (reference_folder / "model.glb").stat().st_size != reference_manifest["bytes"]):
        raise ValueError("Reference closure is missing or stale. Validate it before extending the series.")
    folders = [directory / "prepared/pilot"]
    stages_directory = directory / "prepared/stages"
    if stages_directory.exists():
        folders += sorted(path for path in stages_directory.iterdir() if path.is_dir() and re.fullmatch(r"\d{2}[a-z]?", path.name) and path.name != "01")
    summary = {"reference_stage": reference_stage, "requires_visual_review": True, "stages": []}
    for folder in folders:
        stage = "01" if folder.name == "pilot" else folder.name
        if not (folder / "manifest.json").exists():
            continue
        item = {"stage": stage}
        summary["stages"].append(item)
        try:
            manifest = json.loads((folder / "manifest.json").read_text(encoding="utf8"))
            if manifest["stage"] != stage or (folder / "model.glb").stat().st_size != manifest["bytes"]:
                raise ValueError("Prepared model does not match its manifest")
            closure_path = folder / "closure.json"
            if closure_path.exists():
                existing = json.loads(closure_path.read_text(encoding="utf8"))
                if (existing.get("version") == 1 and existing.get("kind") == "visual-closure" and existing.get("display_only") is True
                    and existing.get("surfaces") and current_report(existing, manifest, stage)):
                    item.update(status="existing", reason="Existing closure preserved")
                    print(f"[OK] Stage {stage}: existing closure preserved", flush=True)
                    continue
                raise ValueError("Stale closure exists; inspect it manually before replacing it")
            boundary_path = folder / "boundary.json"
            boundary = json.loads(boundary_path.read_text(encoding="utf8")) if boundary_path.exists() else None
            if boundary is None or boundary.get("version") != 1 or boundary.get("filled") is not False or not current_report(boundary, manifest, stage):
                print(f"[INFO] Stage {stage}: analysing full-resolution boundaries", flush=True)
                # One subprocess at a time releases the large topology arrays
                # completely before the next stage is inspected.
                subprocess.run([sys.executable, str(Path(__file__).with_name("inspect_dissection_boundary.py")),
                                "--mesh-dir", str(directory.resolve()), "--stage", stage], check=True)
                boundary = json.loads(boundary_path.read_text(encoding="utf8"))
            matches = match_candidates(reference["surfaces"], boundary["candidates"])
            item["matches"] = matches
            selected = []
            candidates = {candidate["id"]: candidate for candidate in boundary["candidates"]}
            for match in matches:
                if match["candidate_id"] is None:
                    continue
                try:
                    cap_surface(candidates[match["candidate_id"]])
                    selected.append(match["candidate_id"])
                except ValueError as error:
                    match.update(candidate_id=None, reason=str(error))
            if selected:
                prepare(directory, stage, selected)
            item["status"] = "prepared" if len(selected) == len(reference["surfaces"]) else "partial" if selected else "review"
            print(f"[{'OK' if item['status'] == 'prepared' else 'REVIEW'}] Stage {stage}: {len(selected)}/{len(reference['surfaces'])} matched closures", flush=True)
        except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
            item.update(status="error", reason=str(error))
            print(f"[ERROR] Stage {stage}: {error}", flush=True)
        finally:
            write_json(directory / "prepared/closure-series-report.json", summary)
    counts = {status: sum(item["status"] == status for item in summary["stages"]) for status in ("prepared", "existing", "partial", "review", "error")}
    print(f"[DONE] {counts['prepared']} prepared; {counts['existing']} preserved; {counts['partial']} partial; {counts['review']} need review; {counts['error']} errors", flush=True)
    print(f"[INFO] Report: {directory / 'prepared/closure-series-report.json'}", flush=True)
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mesh-dir", type=Path, required=True)
    parser.add_argument("--reference-stage", default="01")
    args = parser.parse_args()
    result = prepare_series(args.mesh_dir, args.reference_stage)
    raise SystemExit(any(item["status"] == "error" for item in result["stages"]))
