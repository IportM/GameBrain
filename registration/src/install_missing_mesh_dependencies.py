"""Install missing mesh packages while constraining every existing package version."""
import importlib
import importlib.metadata
import importlib.util
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from probe_environment import MESH_PACKAGES


def canonical(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def installed_versions():
    return {canonical(dist.metadata["Name"]): dist.version
            for dist in importlib.metadata.distributions() if dist.metadata.get("Name")}


def install_missing():
    installed = installed_versions()
    missing = []
    for module, package in MESH_PACKAGES:
        if importlib.util.find_spec(module) is None:
            if canonical(package) in installed:
                raise RuntimeError(f"{package} is installed but its module is missing. No automatic reinstall was performed.")
            missing.append(package)
    if missing:
        requirements = Path(__file__).resolve().parents[1] / "requirements-dissection.txt"
        pins = dict(line.strip().split("==", 1) for line in requirements.read_text().splitlines()
                    if "==" in line and not line.lstrip().startswith("#"))
        targets = [f"{package}=={pins[package]}" for package in missing]
        print("Installing missing mesh dependencies only: " + ", ".join(missing), flush=True)
        with tempfile.TemporaryDirectory(prefix="gamebrain-mesh-deps-") as temporary:
            constraints = Path(temporary) / "installed-versions.txt"
            constraints.write_text("\n".join(f"{name}=={version}" for name, version in sorted(installed.items())), encoding="utf-8")
            result = subprocess.run([sys.executable, "-m", "pip", "install", "--constraint", str(constraints), *targets], check=False)
        if result.returncode:
            raise RuntimeError("Installation failed. Existing versions were protected by constraints; do not force upgrades in this custom environment. Review the pip error above.")
        importlib.invalidate_caches()
    else:
        print("All mesh dependencies are already installed; nothing to install.", flush=True)
    for module, _package in MESH_PACKAGES:
        importlib.import_module(module)
    print("[OK] Mesh imports and visual closure dependencies are available.", flush=True)


if __name__ == "__main__":
    try:
        install_missing()
    except Exception as error:
        print(f"[ERROR] {error}", file=sys.stderr, flush=True)
        sys.exit(1)
