"""Conservative display-only transfer from dense annotation points to existing triangles."""
import hashlib
import json

import numpy as np
from scipy.spatial import cKDTree
import trimesh
from trimesh.exchange.gltf import export_glb


class SurfaceColors:
    def __init__(self, source):
        self.source = source
        self.metadata = json.loads(source.with_name("manifest.json").read_text(encoding="utf8"))
        if source.stat().st_size != self.metadata["bytes"]:
            raise ValueError("Prepared photographic mesh does not match its manifest.")
        self.mesh = trimesh.load_scene(source, process=False).to_geometry()
        if not isinstance(self.mesh, trimesh.Trimesh) or not len(self.mesh.faces):
            raise ValueError("A triangular photographic surface is required.")
        self.mesh.visual = trimesh.visual.ColorVisuals()
        self.mesh.metadata.clear()
        corners = self.mesh.vertices[self.mesh.faces]
        lengths = np.linalg.norm(corners[:, [1, 2, 0]] - corners, axis=2)
        span = float(np.max(np.ptp(self.mesh.vertices, axis=0)))
        self.limit = min(span / 200, float(np.median(lengths.max(axis=1))) * 2)
        if not np.isfinite(self.limit) or self.limit <= 0:
            raise ValueError("Invalid photographic mesh scale.")
        self.tree = cKDTree(corners.mean(axis=1))
        self.distance = np.full(len(self.mesh.faces), np.inf)
        self.labels = np.zeros(len(self.mesh.faces), dtype=np.uint32)
        self.colors = np.zeros((len(self.mesh.faces), 4), dtype=np.uint8)

    def add(self, points, identifier, colors):
        if len(colors) != len(points) or colors.ndim != 2 or colors.shape[1] not in (3, 4):
            raise ValueError("Source point colours must match the source points.")
        # Bound temporary query buffers and CPU use, even for millions of source points.
        for start in range(0, len(points), 250_000):
            distance, target = self.tree.query(points[start:start + 250_000], distance_upper_bound=self.limit, workers=2)
            valid = np.isfinite(distance)
            candidate = np.full(len(self.labels), np.inf)
            np.minimum.at(candidate, target[valid], distance[valid])
            closer = candidate < self.distance
            source_indices = np.flatnonzero(valid)
            targets = target[valid]
            winners = closer[targets] & (distance[valid] == candidate[targets])
            winning_targets = targets[winners]
            # Exact ties keep the first original point, consistently with the region assignment.
            unique_targets, first = np.unique(winning_targets, return_index=True)
            chosen = source_indices[winners][first] + start
            self.colors[unique_targets, :3] = colors[chosen, :3]
            self.colors[unique_targets, 3] = colors[chosen, 3] if colors.shape[1] == 4 else 255
            self.distance[closer] = candidate[closer]
            self.labels[closer] = identifier

    def export(self, output, regions):
        scene = trimesh.Scene()
        present = []
        for region in regions:
            selected = self.labels == region["id"]
            if not selected.any():
                continue
            # Reuse only existing triangles. There is no surface reconstruction or gap filling.
            corners = self.mesh.vertices[self.mesh.faces[selected]]
            # Split corners so adjacent faces cannot average two different source colours.
            surface = trimesh.Trimesh(vertices=corners.reshape(-1, 3), faces=np.arange(corners.size // 3).reshape(-1, 3), process=False)
            surface.visual.vertex_colors = np.repeat(self.colors[selected], 3, axis=0)
            surface.metadata["bradipho_region_id"] = region["id"]
            scene.add_geometry(surface, node_name=f"region_{region['id']}", geom_name=f"region_{region['id']}")
            present.append(region["id"])
        mapped = int(np.count_nonzero(self.labels))
        print(f"[INFO] Surface colours: {mapped:,}/{len(self.labels):,} triangles matched. Unmatched triangles retain the photograph.", flush=True)
        if not present:
            return None
        data = export_glb(scene)
        if len(data) > 256 * 1024 ** 2:
            raise ValueError("Surface colour overlay exceeds the viewer budget.")
        pending = output / "surface.glb.part"
        pending.write_bytes(data); pending.replace(output / "surface.glb")
        return {"bytes": len(data), "region_ids": present, "visual_only": True, "method": "nearest-source-to-face-centers",
                "color_method": "matched-source-point-rgba",
                "mapped_triangles": mapped, "total_triangles": len(self.labels), "distance_limit_source_units": self.limit,
                "source_model_bytes": self.metadata["bytes"], "source_file_sha256": self.metadata.get("source_sha256", "")}


def surface_fingerprint(source):
    if source is None or not source.is_file():
        return None
    with source.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()
