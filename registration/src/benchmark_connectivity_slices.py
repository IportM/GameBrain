"""Small local benchmark. Does not modify experiment assets or download data."""
import argparse
from io import BytesIO
import json
from pathlib import Path
from time import perf_counter

import numpy as np
from PIL import Image

from prepare_connectivity_experiment import injection_rgba, projection_rgba


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--experiment-id", type=int, required=True)
    parser.add_argument("--samples-per-plane", type=int, default=7, choices=range(1, 16))
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    folder = root / "registration/connectivity" / str(args.experiment_id)
    manifest = json.loads((folder / "web/manifest.json").read_text(encoding="utf-8"))
    formats = {"webp": {"format": "WEBP", "lossless": True, "method": 0, "exact": True},
               "png1": {"format": "PNG", "compress_level": 1},
               "png3": {"format": "PNG", "compress_level": 3}}
    result = {name: {"seconds": 0., "bytes": 0} for name in formats}
    calculation = 0.
    count = 0
    # pynrrd's default index order is Fortran; np.take may copy the whole volume.
    volume = np.ones((264, 160, 228), dtype=np.float32, order="F")
    extraction = {}
    for method in ("take", "view"):
        start = perf_counter()
        for _ in range(3):
            for axis in range(3):
                index = volume.shape[axis] // 2
                selection = [slice(None)] * 3
                selection[axis] = index
                image = np.take(volume, index, axis=axis) if method == "take" else volume[tuple(selection)]
                assert image.shape == tuple(size for a, size in enumerate(volume.shape) if a != axis)
        extraction[method] = perf_counter() - start
    del volume
    metadata_path = folder / "metadata.json"
    metadata = json.loads(metadata_path.read_text(encoding="utf-8")) if metadata_path.exists() else {}
    coordinates = metadata.get("injectionCoordinatesUm")
    for plane, axis in (("coronal", 0), ("sagittal", 2), ("axial", 1)):
        last = manifest["slice_counts"][plane] - 1
        indexes = set(np.linspace(0, last, args.samples_per_plane).astype(int))
        if coordinates:
            indexes.add(min(last, round(coordinates[axis] / manifest["resolution_um"])))
        for index in sorted(indexes):
            for layer in ("projection", "injection"):
                extension = manifest.get("overlay_format", "webp")
                path = folder / "web/overlays" / layer / plane / f"{plane}-{index:03d}.{extension}"
                with Image.open(path) as source:
                    rgba = np.array(source.convert("RGBA"))
                # Reconstruct representative input from cached alpha; timing only, not analysis data.
                strength = rgba[..., 3].astype(np.float32) / 255
                signal = np.expm1(strength * np.log1p(1000)) / 1000 if layer == "projection" else strength ** 2
                start = perf_counter()
                (projection_rgba if layer == "projection" else injection_rgba)(signal, strength > 0)
                calculation += perf_counter() - start
                image = Image.fromarray(rgba)
                for name, options in formats.items():
                    stream = BytesIO()
                    start = perf_counter()
                    image.save(stream, **options)
                    result[name]["seconds"] += perf_counter() - start
                    result[name]["bytes"] += stream.tell()
                    stream.seek(0)
                    with Image.open(stream) as decoded:
                        np.testing.assert_array_equal(np.asarray(decoded.convert("RGBA")), rgba)
                count += 1
    print(json.dumps({"images": count, "extraction_seconds_9_slices": extraction,
                      "calculation_seconds": calculation, "encoding": result}, indent=2))


if __name__ == "__main__":
    main()
