"""Prepare dissection stages and textured previews sequentially, without registration."""
import argparse
import gc
import json
import re
from pathlib import Path

from prepare_dissection_mesh import prepare


def prepare_series(directory: Path, limit: int | None = None):
    sources = sorted(directory.glob("sub-20_epo-*_ref-01_mesh.obj"))
    for source in sources[:limit]:
        match = re.fullmatch(r"sub-20_epo-(\d{2}[a-z]?)_ref-01_mesh", source.stem)
        if not match:
            continue
        stage = match[1]
        output = directory / "prepared" / ("pilot" if stage == "01" else f"stages/{stage}")
        manifest = output / "manifest.json"
        complete = False
        if manifest.exists() and (output / "model.glb").exists():
            metadata = json.loads(manifest.read_text(encoding="utf8"))
            if metadata.get("version") == 2 and metadata.get("stage") == stage:
                print(f"[OK] Stage {stage} already prepared", flush=True)
                complete = (output / "model.glb").stat().st_size == metadata.get("bytes")
        if not complete:
            print(f"[INFO] Preparing stage {stage}", flush=True)
            prepare(source, source.with_suffix(".jpg"), output, stage)
            gc.collect()
        preview_output = output / "preview"
        preview_manifest = preview_output / "manifest.json"
        preview_complete = False
        if preview_manifest.exists() and (preview_output / "model.glb").exists():
            metadata = json.loads(preview_manifest.read_text(encoding="utf8"))
            preview_complete = metadata.get("quality") == "preview" and metadata.get("stage") == stage and (preview_output / "model.glb").stat().st_size == metadata.get("bytes")
        if not preview_complete:
            prepare(source, source.with_suffix(".jpg"), preview_output, stage, preview=True)
        gc.collect()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mesh-dir", type=Path, required=True)
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be positive")
    prepare_series(args.mesh_dir, args.limit)
