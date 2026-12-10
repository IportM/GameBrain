"""Validate an uploaded surface bundle before preparing it in shared source coordinates."""
import argparse
import gc
import hashlib
import importlib.util
import json
from pathlib import Path
import shlex
import shutil
import struct

import numpy as np
import trimesh

from prepare_dissection_mesh import prepare
from preparation_timings import PreparationTimings
from task_progress import report_progress


def local_file(directory: Path, name: str) -> Path:
    name = name.removeprefix("./")
    if not name or Path(name).name != name or any(char in name for char in "\\/:\x00") or name in (".", ".."):
        raise ValueError(f"External file references are not supported: {name}")
    path = directory / name
    if not path.is_file() or path.is_symlink():
        raise ValueError(f"Missing associated file: {name}. Select it together with the OBJ.")
    return path


def obj_texture(source: Path) -> Path:
    materials = []
    with source.open(encoding="utf-8-sig", errors="strict") as stream:
        while line := stream.readline(1_000_001):
            if len(line) > 1_000_000:
                raise ValueError("An OBJ line exceeds the supported size.")
            line = line.strip()
            fields = line.split(None, 1)
            if fields and fields[0] == "mtllib" and len(fields) == 2:
                # Common photo exports use a single unquoted name, including spaces.
                value = fields[1].strip()
                candidate = value.removeprefix("./")
                if any(char in candidate for char in "\\/:\x00") or candidate in (".", ".."):
                    raise ValueError(f"External file references are not supported: {value}")
                names = [candidate] if (source.parent / candidate).is_file() else shlex.split(candidate, comments=True)
                materials.extend(local_file(source.parent, name) for name in names)
    if not materials:
        raise ValueError("The OBJ does not reference an MTL material file.")
    textures = set()
    for material in materials:
        if material.suffix.lower() != ".mtl" or material.stat().st_size > 4_000_000:
            raise ValueError("Invalid or oversized MTL file.")
        for line in material.read_text(encoding="utf-8-sig").splitlines():
            fields = line.strip().split(None, 1)
            if not fields or not fields[0].lower().startswith(("map_", "bump", "disp", "decal", "refl")):
                continue
            if fields[0].lower() != "map_kd" or len(fields) != 2 or fields[1].startswith("-"):
                raise ValueError("This import supports a shared photographic texture (map_Kd without options), not extra texture maps.")
            name = fields[1].strip().strip('"')
            textures.add(local_file(source.parent, name))
    if len(textures) != 1:
        raise ValueError("This first import supports one shared JPG or PNG texture atlas per OBJ.")
    return textures.pop()


def prepare_glb(source: Path, output: Path, stage: str):
    with source.open("rb") as stream:
        header = stream.read(20)
        if len(header) != 20:
            raise ValueError("Incomplete GLB header.")
        magic, version, length, json_length, kind = struct.unpack("<5I", header)
        if magic != 0x46546C67 or version != 2 or length != source.stat().st_size or kind != 0x4E4F534A or json_length > 16_000_000:
            raise ValueError("Invalid or unsupported GLB file.")
        tree = json.loads(stream.read(json_length))
    if any(entry.get("uri") for key in ("buffers", "images") for entry in tree.get(key, [])):
        raise ValueError("GLB must contain its buffers and textures, without external references.")
    if tree.get("skins") or tree.get("animations"):
        raise ValueError("Import a static surface without animation or skinning.")
    if any(name in tree.get("extensionsUsed", []) for name in ("KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_texture_basisu")):
        raise ValueError("Compressed GLB extensions are not supported by this viewer yet.")
    scene = trimesh.load_scene(source, process=False)
    surfaces = list(scene.geometry.values())
    if not surfaces or any(not isinstance(mesh, trimesh.Trimesh) or not np.isfinite(mesh.vertices).all() for mesh in surfaces):
        raise ValueError("A finite triangular surface is required.")
    bounds = scene.bounds
    if bounds is None or not np.isfinite(bounds).all() or np.max(bounds[1] - bounds[0]) <= 0:
        raise ValueError("Empty or invalid surface bounds.")
    sizes = [getattr(getattr(mesh.visual, "material", None), "baseColorTexture", None) for mesh in surfaces]
    dimensions = [image.size for image in sizes if image is not None]
    with source.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    output.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, output / "model.glb")
    metadata = {"version": 2, "stage": stage, "name": source.stem, "source_file": source.name,
                "triangles": sum(len(mesh.faces) for mesh in surfaces), "vertices": sum(len(mesh.vertices) for mesh in surfaces),
                "bounds": bounds.tolist(), "texture_size": list(max(dimensions, key=lambda size: size[0] * size[1])) if dimensions else [1, 1],
                "texture_sha256": digest, "bytes": source.stat().st_size, "quality": "full", "simplified": False,
                "texture_recompressed": False, "units": "unspecified", "model_url": ""}
    (output / "manifest.json").write_text(json.dumps(metadata), encoding="utf-8")


def import_bundle(directory: Path, output: Path, stage: str, mesh_name: str | None = None, visual_closure=False):
    timings = PreparationTimings()
    try:
        report_progress("Validating associated files")
        with timings.measure("Validate associated files"):
            files = list(directory.iterdir())
            meshes = [local_file(directory, mesh_name)] if mesh_name is not None else [file for file in files if file.suffix.lower() in (".obj", ".glb")]
            if len(meshes) != 1:
                raise ValueError("Select one OBJ with its associated files, or one GLB alone.")
            source = meshes[0]
            if source.suffix.lower() not in (".obj", ".glb"):
                raise ValueError("An OBJ or GLB mesh is required.")
            is_glb = source.suffix.lower() == ".glb"
            if is_glb and mesh_name is None and len(files) != 1:
                raise ValueError("Select a GLB alone.")
            texture = None if is_glb else obj_texture(source)
        if is_glb:
            report_progress("Reading GLB surface")
            with timings.measure("GLB: validate surface and copy original"):
                prepare_glb(source, output, stage)
        else:
            report_progress("Preparing full-resolution surface")
            prepare(source, texture, output, stage, timings=timings)
            with timings.measure("Release full-resolution temporary memory"):
                gc.collect()
            if importlib.util.find_spec("pymeshlab"):
                report_progress("Preparing navigation preview")
                prepare(source, texture, output / "preview", stage, preview=True, timings=timings)
            else:
                print("[INFO] Navigation preview unavailable: install requirements-dissection.txt. Full resolution is retained.", flush=True)
        if visual_closure:
            report_progress("Preparing visual closure")
            try:
                with timings.measure("Visual closure: inspect boundaries and prepare caps"):
                    from prepare_dissection_all_closures import prepare_folder
                    prepare_folder(output, stage)
            except (ImportError, OSError, ValueError, MemoryError) as error:
                print(f"[INFO] Visual closure unavailable: {error}. Original surface is retained.", flush=True)
                metadata = json.loads((output / "manifest.json").read_text(encoding="utf8"))
                metadata["visual_closure"] = {"status": "failed", "closed": 0}
                (output / "manifest.json").write_text(json.dumps(metadata), encoding="utf8")
        report_progress("Surface ready", 1, 1)
    finally:
        timings.write(output)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--stage", required=True)
    parser.add_argument("--mesh", help="Selected mesh in a shared batch upload directory")
    parser.add_argument("--visual-closure", action="store_true", help="Prepare separate cosmetic caps without editing the model")
    args = parser.parse_args()
    import_bundle(args.input_dir, args.output, args.stage, args.mesh, args.visual_closure)
