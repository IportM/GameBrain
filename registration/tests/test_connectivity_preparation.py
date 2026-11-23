from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import prepare_connectivity_experiment as preparation


class ConnectivityPreparationTests(unittest.TestCase):
    def test_lossless_png_preserves_every_channel_including_transparent_pixels(self):
        rgba = np.random.default_rng(42).integers(0, 256, (53, 79, 4), dtype=np.uint8)
        rgba[::2, :, 3] = 0
        stream = io.BytesIO()
        Image.fromarray(rgba).save(stream, format="PNG", compress_level=3)
        stream.seek(0)
        with Image.open(stream) as image:
            np.testing.assert_array_equal(np.asarray(image.convert("RGBA")), rgba)

    def test_slice_extraction_is_a_view_and_preserves_all_orientations(self):
        for order in ("C", "F"):
            volume = np.array(np.arange(120).reshape(4, 5, 6), order=order)
            for plane in preparation.PLANES:
                axis, transpose = plane["axis"], plane["transpose"]
                for index in range(volume.shape[axis]):
                    actual = preparation.extract_slice(volume, axis, index, transpose)
                    expected = np.take(volume, index, axis=axis)
                    if transpose:
                        expected = expected.T
                    np.testing.assert_array_equal(actual, expected)
                    self.assertTrue(np.shares_memory(actual, volume))

    def test_parallel_overlays_preserve_exact_rgba_values(self):
        projection = np.linspace(0, 1, 24, dtype=np.float32).reshape(4, 3, 2)
        injection = 1 - projection
        mask = projection > 0.2
        with tempfile.TemporaryDirectory() as directory, redirect_stdout(io.StringIO()):
            output = Path(directory)
            counts = preparation.export_overlays(projection, injection, mask, output)
            self.assertEqual(counts, {"coronal": 4, "sagittal": 2, "axial": 3})
            for plane in preparation.PLANES:
                name, axis, transpose = plane["name"], plane["axis"], plane["transpose"]
                for index in range(counts[name]):
                    valid = preparation.extract_slice(mask, axis, index, transpose)
                    for layer, volume, encode in (
                        ("projection", projection, preparation.projection_rgba),
                        ("injection", injection, preparation.injection_rgba),
                    ):
                        expected = encode(preparation.extract_slice(volume, axis, index, transpose), valid)
                        with Image.open(output / "overlays" / layer / name / f"{name}-{index:03d}.png") as image:
                            self.assertEqual(image.format, "PNG")
                            np.testing.assert_array_equal(np.asarray(image.convert("RGBA")), expected)

    def test_three_downloads_start_concurrently(self):
        barrier = threading.Barrier(3)
        calls = []

        def download(_experiment, image, _resolution, _destination, _progress=None):
            calls.append(image)
            barrier.wait(timeout=3)

        volume = np.ones((4, 4, 4), dtype=np.float32)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            annotation = root / "annotation.nrrd"
            annotation.touch()
            arguments = ["prepare", "--experiment-id", "42", "--output", str(root / "result"), "--annotation-mask", str(annotation)]
            with patch.object(sys, "argv", arguments), \
                    patch.object(preparation, "download_volume", side_effect=download), \
                    patch.object(preparation.nrrd, "read", return_value=(volume, {})), \
                    patch.object(preparation, "export_overlays", return_value={"coronal": 4, "sagittal": 4, "axial": 4}), \
                    patch.object(preparation, "export_point_cloud", return_value=1), \
                    patch.object(preparation, "export_volume", return_value=(2, 2, 2)), \
                    redirect_stdout(io.StringIO()):
                preparation.main()
            self.assertCountEqual(calls, preparation.VOLUMES)
            manifest = json.loads((root / "result/web/manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["experiment_id"], 42)
            self.assertEqual(manifest["resolution_um"], 25)
            self.assertEqual(manifest["volume_resolution_um"], 50)
            self.assertEqual(manifest["preparation_version"], 3)
            self.assertEqual(manifest["overlay_format"], "png")

    def test_25um_signal_is_max_pooled_into_50um_volume_without_axis_swap(self):
        source = np.zeros((4, 4, 4), dtype=np.float32)
        source[3, 1, 2] = .8
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "volume.bin"
            shape = preparation.export_volume(source, 25, path)
            self.assertEqual(shape, (2, 2, 2))
            texture = np.fromfile(path, dtype=np.uint8).reshape(2, 2, 2)
            self.assertEqual(texture[1, 0, 1], 204)
            self.assertEqual(np.count_nonzero(texture), 1)

    def test_download_progress_waits_for_all_sizes_then_aggregates(self):
        progress = preparation.DownloadProgress()
        with patch.object(preparation, "report_progress") as report:
            progress.update("projection_density", 20, 100, True)
            report.assert_called_with("Téléchargement des volumes Allen")
            progress.update("injection_density", 10, 50, True)
            progress.update("data_mask", 25, 25, True)
            report.assert_called_with("Téléchargement des volumes Allen", 55, 175, "bytes")
            progress.update("projection_density", 100, 100, True)
            progress.update("injection_density", 50, 50, True)
            report.assert_called_with("Téléchargement des volumes Allen", 175, 175, "bytes")

    def test_slice_progress_spans_all_three_orientations(self):
        volume = np.ones((4, 3, 2), dtype=np.float32)
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(preparation, "report_progress") as report, \
                redirect_stdout(io.StringIO()):
            preparation.export_overlays(volume, volume, volume > 0, Path(directory))
            values = [call.args for call in report.call_args_list]
            self.assertEqual(values[0], ("Préparation des coupes", 0, 9))
            self.assertEqual(values[-1], ("Préparation des coupes", 9, 9))
            self.assertEqual([v[1] for v in values], sorted(v[1] for v in values))


if __name__ == "__main__":
    unittest.main()
