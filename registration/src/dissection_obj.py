"""Conservative native OBJ loading, with the existing reader for richer layouts."""
import re

import numpy as np
import trimesh

from preparation_timings import measure


_TRIANGLE = re.compile(r"[1-9][0-9]*/[1-9][0-9]*(?:\s+[1-9][0-9]*/[1-9][0-9]*){2}\s*", re.ASCII)


def native_layout(source):
    vertices = faces = textures = 0
    with source.open(encoding="utf-8-sig", errors="strict") as stream:
        while line := stream.readline(1_000_001):
            if len(line) > 1_000_000 or "\\" in line:
                return None
            fields = line.partition("#")[0].split(None, 1)
            if not fields:
                continue
            kind = fields[0]
            value = fields[1] if len(fields) == 2 else ""
            if kind == "v":
                if len(value.split()) not in (3, 6):
                    return None
                vertices += 1
            elif kind == "vt":
                if len(value.split()) != 2:
                    return None
                textures += 1
            elif kind == "f":
                if not _TRIANGLE.fullmatch(value):
                    return None
                faces += 1
            elif kind not in ("o", "g", "s", "mtllib", "usemtl"):
                # In particular, preserve explicit vn normals using the reference reader.
                return None
    return (vertices, faces) if vertices and faces and textures else None


def textured_scene(mesh, image, preserve_colors=False):
    faces = mesh.face_matrix()
    uv = mesh.wedge_tex_coord_matrix()
    if not mesh.has_wedge_tex_coord() or uv.shape != (faces.size, 2):
        raise ValueError("The native reader did not retain per-corner texture coordinates.")
    # Position indices, not positions, keep coincident disconnected surfaces separate.
    flat = faces.reshape(-1)
    # GLB encodes UVs as float32. Exact binary keys avoid a larger float64
    # position-index/UV table and never round coordinates beyond that encoding.
    keys = np.empty(flat.size, dtype=[("vertex", np.int64), ("uv", np.float32, (2,))])
    keys["vertex"] = flat
    keys["uv"] = uv
    values, unique, inverse = np.unique(keys.view("V16"), return_index=True, return_inverse=True)
    vertices = mesh.vertex_matrix()[flat[unique]]
    texcoords = uv[unique]
    del keys, values
    surface = trimesh.Trimesh(vertices=vertices, faces=inverse.reshape(-1, 3), process=False,
        visual=trimesh.visual.TextureVisuals(uv=texcoords, image=image))
    if preserve_colors and mesh.has_vertex_color():
        # Match the reference reader's separate vertex attribute; the existing
        # photographic TextureVisuals remain the display source.
        surface.vertex_attributes["color"] = mesh.vertex_color_matrix()[flat[unique], :3]
    return trimesh.Scene(surface)


def load_full_scene(source, image, timings=None, native_min_bytes=32_000_000):
    try:
        import pymeshlab
    except (ImportError, OSError):
        pymeshlab = None
    layout = None
    if pymeshlab is not None and source.stat().st_size >= native_min_bytes:
        with measure(timings, "Full: inspect OBJ layout"):
            layout = native_layout(source)
    if layout:
        print("[INFO] Full-resolution reader: MeshLab (no simplification)", flush=True)
        with measure(timings, "Full: read OBJ (MeshLab)"):
            meshes = pymeshlab.MeshSet()
            meshes.load_new_mesh(str(source.resolve()))
            mesh = meshes.current_mesh()
        if (mesh.vertex_number(), mesh.face_number()) == layout and mesh.has_wedge_tex_coord():
            with measure(timings, "Full: rebuild UV seams"):
                scene = textured_scene(mesh, image, preserve_colors=True)
            return scene, "meshlab"
        print("[INFO] Native counts/UVs differ; retaining the reference OBJ reader", flush=True)
        del mesh, meshes
    print("[INFO] Full-resolution reader: trimesh (reference layout)", flush=True)
    with measure(timings, "Full: read OBJ (trimesh)"):
        scene = trimesh.load_scene(source, process=False, maintain_order=False)
    return scene, "trimesh"
