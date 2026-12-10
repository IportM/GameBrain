import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const python = process.env.GAMEBRAIN_PYTHON ? resolve(root, process.env.GAMEBRAIN_PYTHON)
  : resolve(root, ".venv-registration", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
if (!existsSync(python)) {
  console.error("Python environment unavailable. Run setup first or set GAMEBRAIN_PYTHON.");
  process.exitCode = 1;
} else {
  const check = spawnSync(python, ["-c", "import pymeshlab, trimesh, PIL"], { windowsHide: true, stdio: "ignore" });
  if (check.status !== 0) {
    console.error(`Install preparation dependencies first:\n"${python}" -m pip install -r "${resolve(root, "registration/requirements-dissection.txt")}"`);
    process.exitCode = 1;
  } else {
    const result = spawnSync(python, [resolve(root, "registration/src/prepare_bradipho.py"), ...process.argv.slice(2)], {
      cwd: root, windowsHide: true, stdio: "inherit", env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
    });
    if (result.error) console.error(result.error.message);
    process.exitCode = result.status ?? 1;
  }
}
