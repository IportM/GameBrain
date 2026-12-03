import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";

export function dissectionObjPreview(directory: string, metadata: { stage: string; bytes: number; texture_sha256: string }) {
  try {
    const base = realpathSync(resolve(directory, "obj"));
    const manifest = JSON.parse(readFileSync(resolve(base, "manifest.json"), "utf8"));
    if (manifest.version !== 1 || manifest.stage !== metadata.stage || manifest.source_glb_bytes !== metadata.bytes || manifest.texture_sha256 !== metadata.texture_sha256) return null;
    const files = { obj: resolve(base, "model.obj"), mtl: resolve(base, "material.mtl"), texture: resolve(base, "texture.jpg") };
    for (const file of Object.values(files)) if (relative(base, realpathSync(file)).startsWith("..") || !statSync(file).isFile()) return null;
    const bytes = Object.values(files).reduce((sum, file) => sum + statSync(file).size, 0);
    return bytes === manifest.bytes ? { files, bytes } : null;
  } catch { return null; }
}

// Only expose the three associated files of a published stage, never arbitrary paths.
export function dissectionSource(root: string, metadata: { stage: string; source_file: string; texture_file?: string }, imported: boolean) {
  const obj = metadata.source_file, texture = metadata.texture_file;
  if (!obj || basename(obj) !== obj || !obj.toLowerCase().endsWith(".obj") || !texture || basename(texture) !== texture) return null;
  const names = { obj, mtl: obj.replace(/\.obj$/i, ".mtl"), texture };
  const directories: string[] = [];
  if (imported) {
    const jobs = resolve(root, "Mesh/imports/jobs");
    try {
      for (const id of readdirSync(jobs)) {
        if (!/^[a-f0-9-]{36}$/.test(id)) continue;
        try {
          const reportPath = resolve(jobs, id, "preparation-timings.json");
          if (existsSync(reportPath)) {
            const report = JSON.parse(readFileSync(reportPath, "utf8"));
            if (report.status !== "completed" || report.stage !== metadata.stage) continue;
          }
          // Legacy imports predate timing reports. Only an unambiguous matching bundle
          // is eligible, and this function is called with an already published manifest.
          directories.push(resolve(jobs, id, "source"));
        } catch { /* Incomplete job. */ }
      }
    } catch { /* No retained sources. */ }
  } else directories.push(resolve(root, "Mesh"));
  const candidates = [];
  for (const directory of directories) {
    try {
      const base = realpathSync(directory);
      const files = Object.fromEntries(Object.entries(names).map(([key, name]) => [key, realpathSync(resolve(base, name))])) as Record<keyof typeof names, string>;
      if (Object.values(files).some((file) => { const path = relative(base, file); return isAbsolute(path) || path.startsWith(`..${sep}`) || path === ".." || !statSync(file).isFile(); })) continue;
      candidates.push({ files, bytes: Object.values(files).reduce((sum, file) => sum + statSync(file).size, 0) });
    } catch { /* This job does not contain this source bundle. */ }
  }
  return candidates.length === 1 ? candidates[0] : null;
}
