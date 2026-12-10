"""Package prepared reference files for a GitHub data release; sources are read-only."""
import argparse
import hashlib
import json
from pathlib import Path
import zipfile

RELEASE = "bradipho-data-v1"
PART_BYTES = 512 * 1024 ** 2
ASSET_NAMES = {"manifest.json", "model.glb", "preview.glb", "surface.glb", "boundary.json", "closure.json"}


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def package_data(root):
    prepared = root / "Bradipho/prepared"
    output = root / ".tmp-registration" / RELEASE
    output.mkdir(parents=True, exist_ok=True)
    entries = []
    for specimen, side in (("01", "R"), ("02", "L")):
        folder = prepared / f"spc-{specimen}"
        if not (folder / "pilot/model.glb").is_file():
            raise ValueError(f"Prepare specimen {specimen} before publishing")
        for path in sorted(folder.rglob("*")):
            if path.is_symlink():
                raise ValueError(f"Refusing a symbolic-link asset: {path}")
            if path.is_file() and path.name in ASSET_NAMES:
                entries.append((path, path.relative_to(prepared).as_posix()))
        for family in ("epo-all_dissection", "epo-all_annotation", "tractography"):
            license_root = root / "Bradipho" / f"spc-{specimen}_hem-{side}_{family}" / "LICENSE"
            for name in ("LICENSE.md", "THIRD_PARTY_NOTICES.md"):
                source = license_root / name
                if not source.is_file():
                    raise ValueError(f"Required licence missing: {source}")
                entries.append((source, f"spc-{specimen}/licenses/{family}/{name}"))
        notice = output / f"spc-{specimen}-ATTRIBUTION.md"
        notice.write_text(
            "# BraDiPho prepared display data\n\n"
            "Source: https://bradipho.eu/ — Vavassori et al. (2025), Nature Communications, "
            "https://doi.org/10.1038/s41467-025-64788-y.\n\n"
            "Copyright Fondazione Bruno Kessler (FBK) and ASUIT. Preserve all supplied LICENSE and "
            "THIRD_PARTY_NOTICES files; component-specific conditions continue to apply. "
            "The GameBrain publisher confirmed additional redistribution permission for the AG bundles.\n\n"
            "GameBrain changes: conversion to GLB, separate simplified navigation previews, sampled annotation "
            "displays and display-only colour transfers onto existing photographic triangles. Cosmetic closures "
            "are visual caps, not reconstructed anatomical data. Original coordinate frames and source files "
            "were retained. Previews and colour transfers are not quantitative segmentations or validated "
            "anatomical reconstructions. No endorsement by the source authors is implied.\n",
            encoding="utf8")
        entries.append((notice, f"spc-{specimen}/licenses/ATTRIBUTION.md"))
    parts = []
    current, size = [], 0
    for path, name in entries:
        length = path.stat().st_size
        if length > PART_BYTES:
            raise ValueError(f"Asset exceeds package part size: {name}")
        if current and size + length > PART_BYTES:
            parts.append(current); current, size = [], 0
        current.append((path, name)); size += length
    if current:
        parts.append(current)
    archives = []
    for index, files in enumerate(parts, 1):
        name = f"{RELEASE}-part-{index:03}.zip"
        archive = output / name
        print(f"[INFO] Package {index}/{len(parts)}: {name}", flush=True)
        pending = archive.with_suffix(".zip.part")
        records = []
        with zipfile.ZipFile(pending, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=False) as zip:
            for path, relative in files:
                size = path.stat().st_size
                checksum = hashlib.sha256()
                with path.open("rb") as source, zip.open(relative, "w") as target:
                    while chunk := source.read(1024 ** 2):
                        checksum.update(chunk); target.write(chunk)
                if path.stat().st_size != size:
                    raise ValueError(f"Source changed during packaging: {relative}")
                records.append({"path": relative, "bytes": size, "sha256": checksum.hexdigest()})
        pending.replace(archive)
        archives.append({"name": name, "bytes": archive.stat().st_size, "sha256": digest(archive), "files": records})
    manifest = {"version": 1, "repository": "IportM/GameBrain", "release": RELEASE, "archives": archives}
    destination = root / "web/data/bradipho-v1.json"
    destination.parent.mkdir(parents=True, exist_ok=True)
    pending = destination.with_suffix(".json.part")
    pending.write_text(json.dumps(manifest, indent=2), encoding="utf8")
    pending.replace(destination)
    print(f"[OK] {len(archives)} archives, {sum(item['bytes'] for item in archives) / 1024**3:.2f} GiB. Not published yet.", flush=True)
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    package_data(parser.parse_args().root.resolve())
