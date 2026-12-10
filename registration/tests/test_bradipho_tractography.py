import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from prepare_bradipho_tractography import prepare, sources, navigation_preview


class BraDiPhoTractographyTests(unittest.TestCase):
    def test_open_ribbons_are_actually_reduced_without_merging_disconnected_surfaces(self):
        ribbons = []
        for offset in range(3):
            x = np.linspace(0, 10, 151)
            center = np.column_stack([x, np.sin(x) * .2 + offset, np.cos(x) * .2])
            vertices = np.repeat(center, 2, axis=0)
            vertices[0::2, 1] -= .015
            vertices[1::2, 1] += .015
            faces = [[2*i, 2*i+1, 2*i+2] for i in range(150)] + [[2*i+1, 2*i+3, 2*i+2] for i in range(150)]
            ribbons.append(trimesh.Trimesh(vertices, faces, process=False))
        mesh = trimesh.util.concatenate(ribbons)
        mesh.visual.vertex_colors = np.tile([123, 45, 67, 255], (len(mesh.vertices), 1))
        import pymeshlab
        locked = pymeshlab.MeshSet()
        locked.add_mesh(pymeshlab.Mesh(vertex_matrix=np.asarray(mesh.vertices), face_matrix=np.asarray(mesh.faces)))
        locked.meshing_decimation_quadric_edge_collapse(targetfacenum=100, preserveboundary=True,
                                                       preservenormal=True, preservetopology=True, optimalplacement=True)
        self.assertEqual(locked.current_mesh().face_number(), len(mesh.faces), "The old boundary lock reproduces the no-reduction failure")
        with contextlib.redirect_stdout(io.StringIO()):
            preview = navigation_preview(mesh, 100)
        self.assertLessEqual(len(preview.faces), 100)
        self.assertEqual(len(preview.split(only_watertight=False)), 3)
        np.testing.assert_array_equal(np.unique(preview.visual.vertex_colors, axis=0), [[123, 45, 67, 255]])
        self.assertTrue(np.all(preview.bounds[0] >= mesh.bounds[0] - 1e-9))
        self.assertTrue(np.all(preview.bounds[1] <= mesh.bounds[1] + 1e-9))
        source_vertices = set(map(tuple, mesh.vertices))
        self.assertTrue(all(tuple(vertex) in source_vertices for vertex in preview.vertices), "Endpoint-only simplification retains source vertex positions")
        with contextlib.redirect_stdout(io.StringIO()):
            tiny = mesh.copy()
            tiny.vertices = tiny.vertices * .001 + [.01, -.02, .03]
            tiny_preview = navigation_preview(tiny, 100)
        self.assertLessEqual(len(tiny_preview.faces), 100)
        self.assertTrue(np.all(tiny_preview.bounds[0] >= tiny.bounds[0] - 1e-9))
        self.assertTrue(np.all(tiny_preview.bounds[1] <= tiny.bounds[1] + 1e-9))

    def test_preview_variable_colours_use_source_rgba_without_inventing_a_palette(self):
        mesh = trimesh.creation.icosphere(subdivisions=2)
        colors = np.array([[255, 0, 0, 255], [0, 123, 255, 100]], dtype=np.uint8)
        mesh.visual.vertex_colors = colors[np.arange(len(mesh.vertices)) % 2]
        with contextlib.redirect_stdout(io.StringIO()):
            preview = navigation_preview(mesh, 100)
        self.assertLess(len(preview.faces), len(mesh.faces))
        self.assertTrue(preview.is_watertight)
        self.assertTrue(set(map(tuple, np.unique(preview.visual.vertex_colors, axis=0))).issubset(set(map(tuple, colors))))

    def test_exact_surface_positions_topology_rgba_and_resume(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            vertices = np.array([[10., 20., 30.], [11., 20., 30.], [10., 21., 30.], [10., 20., 31.]])
            faces = np.array([[0, 1, 2], [0, 3, 1]])
            colors = np.array([[12, 87, 190, 255], [101, 42, 33, 99], [1, 2, 3, 255], [250, 140, 180, 255]], dtype=np.uint8)
            path = root / "spc-01_hem-R_HCP842_tractography_AF.ply"
            path.write_bytes(trimesh.Trimesh(vertices, faces, vertex_colors=colors, process=False).export(file_type="ply"))
            original = path.read_bytes()
            prepare(root)
            folder = root / "prepared/spc-01/tractography/HCP842/AF"
            report = json.loads((folder / "manifest.json").read_text())
            scene = trimesh.load(folder / "model.glb", process=False)
            mesh = next(iter(scene.geometry.values()))
            np.testing.assert_array_equal(mesh.vertices, vertices)
            np.testing.assert_array_equal(mesh.faces, faces)
            np.testing.assert_array_equal(mesh.visual.vertex_colors, colors)
            self.assertEqual(report["vertices"], 4)
            self.assertEqual(report["triangles"], 2)
            self.assertEqual(report["coordinates"], "source-unchanged")
            self.assertEqual(path.read_bytes(), original)
            timestamp = (folder / "model.glb").stat().st_mtime_ns
            prepare(root)
            self.assertEqual((folder / "model.glb").stat().st_mtime_ns, timestamp)
            colors[0] = [11, 12, 13, 14]
            path.write_bytes(trimesh.Trimesh(vertices, faces, vertex_colors=colors, process=False).export(file_type="ply"))
            prepare(root)
            updated = json.loads((folder / "manifest.json").read_text())
            self.assertNotEqual(updated["source_sha256"], report["source_sha256"])

    def test_duplicate_sources_and_empty_subset_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            with self.assertRaises(ValueError):
                prepare(root)
            name = "spc-01_hem-R_AG_tractography_A.ply"
            (root / name).touch()
            (root / "duplicate").mkdir()
            (root / "duplicate" / name).touch()
            with self.assertRaises(ValueError):
                sources(root)

    def test_preview_is_separate_resumable_and_never_rewrites_the_full_model(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            mesh = trimesh.creation.icosphere(subdivisions=3)
            mesh.vertices += [10, 20, 30]
            mesh.visual.vertex_colors = np.tile([123, 45, 67, 199], (len(mesh.vertices), 1))
            path = root / "spc-01_hem-R_HCP842_tractography_AF.ply"
            path.write_bytes(mesh.export(file_type="ply"))
            source = path.read_bytes()
            prepare(root)
            folder = root / "prepared/spc-01/tractography/HCP842/AF"
            full = (folder / "model.glb").read_bytes()
            full_time = (folder / "model.glb").stat().st_mtime_ns
            prepare(root, preview_triangles=200)
            report = json.loads((folder / "manifest.json").read_text())
            self.assertLess(report["preview"]["triangles"], report["triangles"])
            self.assertTrue(report["preview"]["visual_only"])
            self.assertEqual(report["preview"]["source_sha256"], report["source_sha256"])
            preview = next(iter(trimesh.load(folder / "preview.glb", process=False).geometry.values()))
            np.testing.assert_array_equal(np.unique(preview.visual.vertex_colors, axis=0), [[123, 45, 67, 199]])
            self.assertGreater(preview.vertices[:, 0].mean(), 9)
            self.assertEqual(path.read_bytes(), source)
            self.assertEqual((folder / "model.glb").read_bytes(), full)
            self.assertEqual((folder / "model.glb").stat().st_mtime_ns, full_time)
            preview_time = (folder / "preview.glb").stat().st_mtime_ns
            prepare(root, preview_triangles=200)
            self.assertEqual((folder / "preview.glb").stat().st_mtime_ns, preview_time)
            # Legacy boundary-locked previews must be regenerated, not treated as finished.
            report["preview"].pop("algorithm_version", None)
            (folder / "manifest.json").write_text(json.dumps(report))
            prepare(root, preview_triangles=200)
            self.assertEqual(json.loads((folder / "manifest.json").read_text())["preview"]["algorithm_version"], 3)
            self.assertEqual((folder / "model.glb").read_bytes(), full)
            prepare(root, preview_triangles=300)
            self.assertEqual((folder / "model.glb").read_bytes(), full)
            self.assertEqual(json.loads((folder / "manifest.json").read_text())["preview"]["target_triangles"], 300)
