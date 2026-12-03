"""Compare readers using a generated textured grid, never a user mesh."""
import argparse
import contextlib
import gc
import io
import json
from pathlib import Path
import tempfile
from time import perf_counter

from PIL import Image
import trimesh

from dissection_obj import load_full_scene


def benchmark(width=600, repeats=2):
    with tempfile.TemporaryDirectory(prefix="gamebrain-obj-benchmark-") as temporary:
        root = Path(temporary)
        Image.new("RGB", (64, 64), (140, 80, 40)).save(root / "texture.jpg")
        (root / "surface.mtl").write_text("newmtl photo\nmap_Kd texture.jpg\n")
        source = root / "surface.obj"
        with source.open("w") as stream:
            stream.write("mtllib surface.mtl\nusemtl photo\n")
            for y in range(width):
                for x in range(width):
                    stream.write(f"v {10+x/10:.8f} {20+y/10:.8f} 30 0.682353 0.568627 0.415686\nvt {x/(width-1):.10f} {y/(width-1):.10f}\n")
            for y in range(width - 1):
                for x in range(width - 1):
                    a = y * width + x + 1
                    b, c, d = a + 1, a + width, a + width + 1
                    stream.write(f"f {a}/{a} {b}/{b} {d}/{d}\nf {a}/{a} {d}/{d} {c}/{c}\n")
        with Image.open(root / "texture.jpg") as texture:
            image = texture.copy()
        durations = {"reference": [], "optimized": []}
        selected = ""
        for repeat in range(repeats):
            for reader in (["reference", "optimized"] if repeat % 2 == 0 else ["optimized", "reference"]):
                gc.collect()
                start = perf_counter()
                with contextlib.redirect_stdout(io.StringIO()):
                    if reader == "reference":
                        scene = trimesh.load_scene(source, process=False, maintain_order=False)
                    else:
                        scene, selected = load_full_scene(source, image)
                    _ = scene.bounds
                durations[reader].append(perf_counter() - start)
                assert sum(len(mesh.faces) for mesh in scene.geometry.values()) == 2 * (width - 1) ** 2
                del scene
        return {"fixture": "synthetic textured grid", "triangles": 2 * (width - 1) ** 2,
                "file_bytes": source.stat().st_size, "selected_reader": selected,
                "seconds_including_bounds": durations, "scope": "reader only; no export or decimation, not a real-data estimate"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--width", type=int, default=600)
    parser.add_argument("--repeats", type=int, default=2)
    args = parser.parse_args()
    if not 3 <= args.width <= 600 or not 1 <= args.repeats <= 5:
        parser.error("width must be 3..600 and repeats 1..5")
    print(json.dumps(benchmark(args.width, args.repeats), indent=2))
