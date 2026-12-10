import { mkdtempSync, mkdirSync, readFileSync, rmSync, renameSync, openSync, closeSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_REPOSITORY, downloadArchive, extractDataArchive, noLinks, safeDataPath, validLocalFile, validateDataManifest } from "./data-files.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export async function installData({ root = projectRoot, manifest, fetchImpl = fetch, log = console.log, releaseBase, signal } = {}) {
  manifest = validateDataManifest(manifest ?? JSON.parse(readFileSync(resolve(root, "web/data/bradipho-v1.json"), "utf8")));
  const prepared = resolve(root, "Bradipho/prepared"), cache = resolve(root, ".tmp-registration/data-downloads", manifest.release);
  noLinks(prepared); noLinks(cache); mkdirSync(cache, { recursive: true });
  const lock = resolve(cache, "install.lock");
  let fd;
  try { fd = openSync(lock, "wx"); }
  catch (error) { if (error.code === "EEXIST") throw new Error(`Another data install is active, or was interrupted. If no installer is running, remove ${lock} and retry.`); throw error; }
  writeFileSync(fd, String(process.pid)); closeSync(fd);
  let downloaded = 0, reused = 0;
  try {
    for (const [index, archive] of manifest.archives.entries()) {
      signal?.throwIfAborted();
      log(`Checking data archive ${index + 1}/${manifest.archives.length}...`);
      const missing = [];
      for (const file of archive.files) {
        if (!(await validLocalFile(safeDataPath(prepared, file.path), file, signal))) missing.push(file);
        else reused++;
      }
      if (!missing.length) { log(`[OK] ${archive.name}: local files already valid`); continue; }
      const zip = resolve(cache, archive.name);
      const base = releaseBase ?? `https://github.com/${DATA_REPOSITORY}/releases/download/${manifest.release}`;
      await downloadArchive(`${base}/${archive.name}`, archive, zip, fetchImpl, log, signal);
      const staging = mkdtempSync(resolve(cache, "extract-"));
      try {
        await extractDataArchive(zip, archive, staging, signal);
        // Publish manifests last within the archive. Never delete unrelated local data.
        missing.sort((a, b) => Number(a.path.endsWith("/manifest.json")) - Number(b.path.endsWith("/manifest.json")));
        for (const file of missing) {
          const target = safeDataPath(prepared, file.path); noLinks(target);
          mkdirSync(dirname(target), { recursive: true });
          renameSync(safeDataPath(staging, file.path), target); downloaded++;
        }
      } finally { noLinks(staging); rmSync(staging, { recursive: true, force: true }); }
      // Completed files are verified on the next run; keep only interrupted archive downloads.
      rmSync(zip, { force: true });
    }
    log(`[OK] BraDiPho 01 and 02 ready (${downloaded} installed, ${reused} already valid).`);
    return { downloaded, reused };
  } finally { unlinkSync(lock); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort(new Error("Data download interrupted; run download:data again to resume.")));
  installData({ signal: controller.signal }).catch((error) => { console.error(`[ERROR] ${error.message}`); process.exitCode = 1; });
}
