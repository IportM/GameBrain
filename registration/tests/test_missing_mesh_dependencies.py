"""Never install real packages in tests."""
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import install_missing_mesh_dependencies as repair


class MissingMeshDependenciesTest(unittest.TestCase):
    def test_complete_environment_is_unchanged(self):
        with patch.object(repair, "installed_versions", return_value={}), \
                patch.object(repair.importlib.util, "find_spec", return_value=object()), \
                patch.object(repair.importlib, "import_module"), \
                patch.object(repair.subprocess, "run") as run:
            repair.install_missing()
        run.assert_not_called()

    def test_only_missing_package_is_requested_and_existing_versions_are_constrained(self):
        calls = []
        def run(args, **_kwargs):
            constraints = Path(args[args.index("--constraint") + 1]).read_text()
            self.assertIn("numpy==1.26.4", constraints)
            self.assertIn("tensorflow==2.16.2", constraints)
            self.assertIn("shapely==2.0.6", constraints)
            calls.append(args)
            return subprocess.CompletedProcess(args, 0)
        with patch.object(repair, "installed_versions", return_value={"numpy": "1.26.4", "tensorflow": "2.16.2", "shapely": "2.0.6"}), \
                patch.object(repair.importlib.util, "find_spec", side_effect=lambda module: None if module == "mapbox_earcut" else object()), \
                patch.object(repair.importlib, "import_module"), \
                patch.object(repair.subprocess, "run", side_effect=run):
            repair.install_missing()
        self.assertEqual(calls[0][-1], "mapbox-earcut==2.1.0")
        self.assertNotIn("--upgrade", calls[0])
        self.assertNotIn("-r", calls[0])

    def test_conflict_stops_without_a_second_unconstrained_attempt(self):
        with patch.object(repair, "installed_versions", return_value={"numpy": "1.26.4"}), \
                patch.object(repair.importlib.util, "find_spec", return_value=None), \
                patch.object(repair.subprocess, "run", return_value=subprocess.CompletedProcess([], 1)) as run:
            with self.assertRaisesRegex(RuntimeError, "protected by constraints"):
                repair.install_missing()
        self.assertEqual(run.call_count, 1)

    def test_broken_existing_installation_is_not_reinstalled(self):
        with patch.object(repair, "installed_versions", return_value={"mapbox-earcut": "2.0.0"}), \
                patch.object(repair.importlib.util, "find_spec", side_effect=lambda module: None if module == "mapbox_earcut" else object()), \
                patch.object(repair.subprocess, "run") as run:
            with self.assertRaisesRegex(RuntimeError, "No automatic reinstall"):
                repair.install_missing()
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
