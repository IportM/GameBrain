"""Offline preparation of BraDiPho reference surfaces; source files stay untouched."""
import argparse
import hashlib
import json
from pathlib import Path
import re

from prepare_dissection_mesh import prepare
from bradipho_specimens import SPECIMENS, specimen_identity


def surface_sources(root, specimen="01"):
    prefix, _, _ = specimen_identity(specimen)
    result = {}
    for path in root.rglob(f"{prefix}_epo-*_dissection.ply"):
        match = re.fullmatch(re.escape(prefix) + r"_epo-(\d{2})_dissection\.ply", path.name)
        if not match:
            continue
        stage = match[1]
        if stage == "00" or stage in result:
            raise ValueError(f"Invalid or duplicate BraDiPho epoch: {stage}")
        texture = path.with_suffix(".jpg")
        if not texture.is_file():
            raise ValueError(f"Missing photograph: {texture.name}")
        result[stage] = (path, texture)
    if not result:
        raise ValueError(f"No extracted BraDiPho {specimen} PLY/JPG surfaces found under Bradipho. Extract the dissection archive first.")
    return sorted(result.items())


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def ready(folder, source_hash, texture_hash):
    try:
        data = json.loads((folder / "manifest.json").read_text(encoding="utf8"))
        return (data.get("source_sha256") == source_hash and data.get("source_texture_sha256") == texture_hash
                and data.get("bradipho_preparation") == 1 and (folder / "model.glb").stat().st_size == data["bytes"])
    except (OSError, ValueError, KeyError):
        return False


def prepare_collection(root, specimen="01"):
    _, identity, hemisphere = specimen_identity(specimen)
    sources = surface_sources(root, specimen)
    for index, (stage, (source, texture)) in enumerate(sources, 1):
        print(f"[INFO] BraDiPho {specimen} epoch {stage} ({index}/{len(sources)})", flush=True)
        source_hash, texture_hash = digest(source), digest(texture)
        output = root / "prepared" / f"spc-{specimen}" / ("pilot" if stage == "01" else f"stages/{stage}")
        for preview, folder in ((False, output), (True, output / "preview")):
            if ready(folder, source_hash, texture_hash):
                print(f"[OK] Already prepared: epoch {stage} {'preview' if preview else 'full'}", flush=True)
                continue
            metadata = prepare(source, texture, folder, stage, preview=preview)
            metadata.update(source_sha256=source_hash, bradipho_preparation=1, specimen=identity, hemisphere=hemisphere)
            pending = folder / "manifest.json.part"
            pending.write_text(json.dumps(metadata, indent=2), encoding="utf8")
            pending.replace(folder / "manifest.json")
    print(f"[OK] BraDiPho {specimen} ready. Reload GameBrain and choose Dissection > Specimen.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2] / "Bradipho")
    parser.add_argument("--specimen", choices=list(SPECIMENS), default="01")
    args = parser.parse_args()
    prepare_collection(args.root.resolve(), args.specimen)
