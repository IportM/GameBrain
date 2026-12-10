"""Prepare a full-resolution surface or a textured navigation preview."""
import argparse
import hashlib
import io
import json
import re
import shutil
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image
import trimesh
from trimesh.exchange.gltf import export_glb
from trimesh.visual.material import PBRMaterial
from preparation_timings import measure
from dissection_obj import load_full_scene, textured_scene


def preview_scene(source: Path, image: Image.Image, target: int = 120_000, timings=None):
    import pymeshlab
    meshes = pymeshlab.MeshSet()
    with measure(timings, f"Preview: read {source.suffix[1:].upper()}"):
        meshes.load_new_mesh(str(source.resolve()))
        original = meshes.current_mesh()
        bounds = np.array([original.vertex_matrix().min(axis=0), original.vertex_matrix().max(axis=0)])
        original_triangles = original.face_number()
    if original_triangles > target:
        with measure(timings, "Preview: decimate geometry"):
            meshes.meshing_decimation_quadric_edge_collapse_with_texture(
                targetfacenum=target, preserveboundary=True, preservenormal=True, extratcoordw=1.0)
    with measure(timings, "Preview: rebuild UV seams"):
        mesh = meshes.current_mesh()
        scene = textured_scene(mesh, image)
    return scene, bounds, original_triangles


def ply_preview(source, texture, image, timings):
    # BraDiPho PLY headers retain old photo names. Normalize only a temporary copy.
    with tempfile.TemporaryDirectory(prefix="gamebrain-ply-") as temporary:
        folder = Path(temporary)
        photo = folder / ("texture" + texture.suffix.lower())
        shutil.copyfile(texture, photo)
        normalized = folder / "surface.ply"
        with source.open("rb") as original, normalized.open("wb") as target:
            for _ in range(256):
                line = original.readline(8192)
                if not line or len(line) >= 8192:
                    raise ValueError("Invalid PLY header.")
                if line.lower().startswith(b"comment texturefile "):
                    line = f"comment TextureFile {photo.name}\n".encode("ascii")
                target.write(line)
                if line.strip() == b"end_header":
                    break
            else:
                raise ValueError("Oversized PLY header.")
            shutil.copyfileobj(original, target)
        return preview_scene(normalized, image, timings=timings)


def prepare(source: Path, texture: Path, output: Path, stage: str = "01", preview: bool = False, timings=None) -> dict:
    if not re.fullmatch(r"\d{2}[a-z]?", stage):
        raise ValueError("Invalid dissection stage identifier.")
    if source.suffix.lower() not in (".obj", ".ply") or texture.suffix.lower() not in (".jpg", ".jpeg", ".png"):
        raise ValueError("An OBJ or PLY and its original JPEG or PNG texture are required.")
    if output.resolve() in (source.resolve().parent, texture.resolve().parent):
        raise ValueError("Use a separate output directory, not the original data directory.")
    quality = "Preview" if preview else "Full"
    with measure(timings, f"{quality}: read texture"):
        jpeg = texture.read_bytes()
        image = Image.open(texture)
        if image.format not in ("JPEG", "PNG"):
            raise ValueError("Expected an original JPEG or PNG texture.")
        mime = "image/png" if image.format == "PNG" else "image/jpeg"
        original_hash = hashlib.sha256(jpeg).hexdigest()
    if preview:
        print("[INFO] Preparing textured navigation preview", flush=True)
        with measure(timings, "Preview: resize and encode texture"):
            image = image.copy()
            image.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
            encoded = io.BytesIO()
            image.save(encoded, format="JPEG", quality=92)
            jpeg = encoded.getvalue()
            mime = "image/jpeg"
        scene, source_bounds, source_triangles = ply_preview(source, texture, image, timings) if source.suffix.lower() == ".ply" else preview_scene(source, image, timings=timings)
    else:
        print(f"[INFO] Reading full-resolution {source.suffix[1:].upper()}; no simplification", flush=True)
        # OBJ corners can share a position but use different UVs at texture seams.
        # Allow vertex splitting: maintaining the original indexing loses those UVs.
        if source.suffix.lower() == ".ply":
            with measure(timings, "Full: read PLY"):
                with source.open("rb") as stream:
                    data = trimesh.exchange.ply.load_ply(stream, fix_texture=True, skip_materials=True)
                data.pop("metadata", None)
                scene = trimesh.Scene(trimesh.Trimesh(**data, process=False))
                reader = "trimesh-ply"
        else:
            scene, reader = load_full_scene(source, image, timings)
        with measure(timings, "Full: compute bounds"):
            source_bounds = scene.bounds
            source_triangles = sum(len(mesh.faces) for mesh in scene.geometry.values())
    if not scene.geometry:
        raise ValueError("The model contains no surface.")
    triangles = 0
    max_position_error = 0.0
    with measure(timings, f"{quality}: validate geometry and materials"):
        for mesh in scene.geometry.values():
            if not isinstance(mesh, trimesh.Trimesh) or mesh.visual.kind != "texture" or mesh.visual.uv is None:
                raise ValueError("A textured triangular surface with UV coordinates is required.")
            if not np.isfinite(mesh.vertices).all() or not np.isfinite(mesh.visual.uv).all():
                raise ValueError("The surface contains invalid positions or UV coordinates.")
            triangles += len(mesh.faces)
            max_position_error = max(max_position_error, float(np.max(np.abs(mesh.vertices - mesh.vertices.astype(np.float32).astype(np.float64)))))
            mesh.visual.material = PBRMaterial(baseColorTexture=image, baseColorFactor=[1., 1., 1., 1.], metallicFactor=0., roughnessFactor=1.)

    def original_texture(buffers, tree):
        images = tree.get("images", [])
        if len(images) != 1:
            raise ValueError("This pilot requires one shared texture atlas.")
        # Embed the chosen JPEG bytes directly; full quality keeps the original file.
        key = list(buffers.keys())[images[0]["bufferView"]]
        buffers[key] = jpeg + b"\0" * (-len(jpeg) % 4)
        images[0]["mimeType"] = mime

    def photograph_material(tree):
        tree.setdefault("extensionsUsed", []).append("KHR_materials_unlit")
        for material in tree.get("materials", []):
            material.setdefault("extensions", {})["KHR_materials_unlit"] = {}

    print(f"[INFO] Exporting {triangles:,} triangles ({'preview' if preview else 'full quality'})", flush=True)
    with measure(timings, f"{quality}: encode GLB (including normals)"):
        glb = export_glb(scene, include_normals=True, buffer_postprocessor=original_texture, tree_postprocessor=photograph_material)
    output.mkdir(parents=True, exist_ok=True)
    with measure(timings, f"{quality}: write GLB to disk"):
        (output / "model.glb.part").write_bytes(glb)
        (output / "model.glb.part").replace(output / "model.glb")
    metadata = {"version": 2, "stage": stage, "name": source.stem, "source_file": source.name,
                "triangles": triangles, "vertices": sum(len(mesh.vertices) for mesh in scene.geometry.values()),
                "bounds": source_bounds.tolist(), "texture_size": list(image.size), "texture_file": texture.name,
                "texture_sha256": hashlib.sha256(jpeg).hexdigest(), "source_texture_sha256": original_hash,
                "texture_recompressed": preview, "quality": "preview" if preview else "full", "source_triangles": source_triangles,
                "simplified": preview, "position_encoding": "float32",
                "obj_reader": "meshlab-preview" if preview else reader,
                "max_position_error_source_units": None if preview else max_position_error,
                "max_position_encoding_error_source_units": max_position_error,
                "units": "unspecified", "bytes": len(glb), "model_url": f"/api/dissection/stages/{stage}/{'preview.glb' if preview else 'model.glb'}"}
    (output / "manifest.json.part").write_text(json.dumps(metadata, indent=2), encoding="utf8")
    (output / "manifest.json.part").replace(output / "manifest.json")
    print(f"[OK] Prepared {len(glb) / 1e6:.1f} MB GLB; original files untouched", flush=True)
    return metadata


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--texture", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--stage", default="01")
    parser.add_argument("--preview", action="store_true")
    args = parser.parse_args()
    prepare(args.input, args.texture, args.output, args.stage, args.preview)
