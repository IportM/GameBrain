"""Export existing navigation previews to OBJ without another simplification or image encoding."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import struct
import tempfile

import numpy as np
import trimesh


def prepare(directory: Path):
    metadata = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    source = directory / "model.glb"
    if metadata.get("quality") != "preview" or source.stat().st_size != metadata["bytes"]:
        raise ValueError(f"Not a complete preview: {directory}")
    output = directory / "obj"
    if output.exists():
        manifest = json.loads((output / "manifest.json").read_text(encoding="utf-8"))
        if manifest["source_glb_bytes"] == metadata["bytes"] and manifest["texture_sha256"] == metadata["texture_sha256"]:
            return False
        raise ValueError(f"Existing OBJ preview is stale: {output}")
    payload = source.read_bytes()
    magic, version, length, json_length, json_type = struct.unpack_from("<5I", payload)
    if (magic, version, length, json_type) != (0x46546C67, 2, len(payload), 0x4E4F534A):
        raise ValueError("Invalid GLB header")
    document = json.loads(payload[20:20 + json_length])
    bin_offset = 28 + json_length
    images = document.get("images", [])
    if len(images) != 1 or images[0].get("mimeType") != "image/jpeg":
        raise ValueError("Expected one embedded JPEG preview")
    view = document["bufferViews"][images[0]["bufferView"]]
    start = bin_offset + view.get("byteOffset", 0)
    photo = payload[start:start + view["byteLength"]]
    # The GLB exporter includes up to three alignment bytes in the image buffer view.
    for padding in range(4):
        candidate = photo[:len(photo) - padding] if padding else photo
        if hashlib.sha256(candidate).hexdigest() == metadata["texture_sha256"]:
            photo = candidate
            break
    if hashlib.sha256(photo).hexdigest() != metadata["texture_sha256"]:
        raise ValueError("Embedded preview texture does not match manifest")
    scene = trimesh.load_scene(io.BytesIO(payload), file_type="glb", process=False)
    nodes = scene.graph.nodes_geometry
    if len(nodes) != 1:
        raise ValueError("Expected a single prepared preview mesh")
    transform, name = scene.graph[nodes[0]]
    if not np.allclose(transform, np.eye(4)):
        raise ValueError("Unexpected preview transform")
    mesh = scene.geometry[name]
    uv = mesh.visual.uv
    if len(mesh.faces) != metadata["triangles"] or uv is None or len(uv) != len(mesh.vertices):
        raise ValueError("Preview geometry or UV mismatch")
    with tempfile.TemporaryDirectory(prefix=".obj-preview-", dir=directory) as temporary:
        bundle = Path(temporary) / "obj"
        bundle.mkdir()
        with (bundle / "model.obj").open("w", encoding="ascii", newline="\n") as stream:
            stream.write("# Navigation preview; same geometry and JPEG as preview GLB\nmtllib material.mtl\n")
            np.savetxt(stream, mesh.vertices, fmt="v %.9g %.9g %.9g")
            np.savetxt(stream, uv, fmt="vt %.9g %.9g")
            stream.write("usemtl photo\n")
            np.savetxt(stream, np.repeat(mesh.faces + 1, 2, axis=1), fmt="f %d/%d %d/%d %d/%d")
        (bundle / "material.mtl").write_text("newmtl photo\nKd 1 1 1\nillum 0\nmap_Kd texture.jpg\n", encoding="ascii")
        (bundle / "texture.jpg").write_bytes(photo)
        manifest = {"version": 1, "stage": metadata["stage"], "source_glb_bytes": metadata["bytes"],
                    "texture_sha256": metadata["texture_sha256"], "triangles": len(mesh.faces),
                    "bytes": sum((bundle / file).stat().st_size for file in ["model.obj", "material.mtl", "texture.jpg"])}
        (bundle / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        bundle.rename(output)
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("Mesh"))
    args = parser.parse_args()
    for prepared in [args.root / "prepared", args.root / "imports/prepared"]:
        for manifest in sorted(prepared.glob("**/preview/manifest.json")):
            created = prepare(manifest.parent)
            print(f"[OK] {'Created' if created else 'Already prepared'} {manifest.parent}", flush=True)
