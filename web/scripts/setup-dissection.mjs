import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const python = process.env.GAMEBRAIN_PYTHON
  ? resolve(root, process.env.GAMEBRAIN_PYTHON)
  : resolve(root, ".venv-registration", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
if (!existsSync(python)) {
  console.error("[ERROR] Python environment not found. Set GAMEBRAIN_PYTHON to the interpreter used by GameBrain, or run the full setup for a new installation.");
  process.exitCode = 1;
} else {
  console.log(`Checking mesh dependencies with ${python}`);
  const result = spawnSync(python, [resolve(root, "registration/src/install_missing_mesh_dependencies.py")], {
    cwd: root, stdio: "inherit", windowsHide: true,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
  });
  if (result.error) console.error(`[ERROR] ${result.error.message}`);
  process.exitCode = result.error ? 1 : result.status ?? 1;
}
