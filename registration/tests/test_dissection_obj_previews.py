import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from prepare_dissection_mesh import prepare as prepare_glb
from prepare_dissection_obj_previews import prepare


class ObjPreviewTests(unittest.TestCase):
    def test_same_triangles_uv_and_encoded_photo_without_changing_glb(self):
        with tempfile.TemporaryDirectory() as temporary, contextlib.redirect_stdout(io.StringIO()):
            root = Path(temporary)
            Image.new("RGB", (8, 8), (170, 85, 42)).save(root / "surface.jpg")
            (root / "surface.mtl").write_text("newmtl photo\nKd 1 1 1\nmap_Kd surface.jpg\n")
            (root / "surface.obj").write_text("mtllib surface.mtl\nusemtl photo\nv 10 20 30\nv 11 20 30\nv 10 21 30\nvt 0 0\nvt 1 0\nvt 0 1\nf 1/1 2/2 3/3\n")
            output = root / "preview"
            metadata = prepare_glb(root / "surface.obj", root / "surface.jpg", output)
            metadata["quality"] = "preview"
            (output / "manifest.json").write_text(json.dumps(metadata))
            original = (output / "model.glb").read_bytes()
            self.assertTrue(prepare(output))
            self.assertFalse(prepare(output))
            self.assertEqual((output / "model.glb").read_bytes(), original)
            self.assertEqual((output / "obj/texture.jpg").read_bytes(), (root / "surface.jpg").read_bytes())
            mesh = trimesh.load(output / "obj/model.obj", process=False, force="mesh")
            self.assertEqual(len(mesh.faces), 1)
            np.testing.assert_allclose(mesh.vertices, [[10, 20, 30], [11, 20, 30], [10, 21, 30]])
            np.testing.assert_allclose(mesh.visual.uv, [[0, 0], [1, 0], [0, 1]])


if __name__ == "__main__":
    unittest.main()
