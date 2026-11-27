import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";

export const registrationMarker = (directory: string) => resolve(directory, ".gamebrain-running.json");

function readManifest(path: string) {
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch { return null; }
}

export function readRegistrationResult(directory: string) {
  const core = resolve(directory, "registration_manifest.json");
  const web = resolve(directory, "native-web", "manifest.json");
  const regions = readManifest(web);
  if (readManifest(core)?.experimental && ["labels", "template", "affine"].some((kind) =>
    !existsSync(resolve(directory, "native-web", `native-${kind}.bin`)))) return null;
  if (!readManifest(core)?.transform_type || !regions?.slice_counts
    || !["coronal", "sagittal", "axial"].every((plane) => Number.isInteger(regions.slice_counts[plane]) && regions.slice_counts[plane] > 0)
    || !existsSync(resolve(directory, "allen_labels_in_input_space.nii.gz"))) return null;
  const written = statSync(web);
  if (written.mtimeMs < statSync(core).mtimeMs) return null;
  return { finishedAt: written.mtime.toISOString(), regionIds: Array.isArray(regions.available_regions) ? regions.available_regions as number[] : [] };
}

export function canExportLabelsOnly(directory: string) {
  const marker = registrationMarker(directory);
  if (existsSync(marker)) {
    // A partial full run can contain both old and new transforms. Never reuse it.
    if (readManifest(marker)?.mode !== "native-labels") return false;
  } else if (readRegistrationResult(directory)) return false;
  const core = readManifest(resolve(directory, "registration_manifest.json"));
  return core?.transform_type === "antsRegistrationSyN[s]"
    && basename(String(core.template ?? "").replaceAll("\\", "/")) === "registration_allen_ccf2017_100um.nii.gz"
    && existsSync(resolve(directory, "allen_labels_in_input_space.nii.gz"));
}

// Only discard completion records and generated meshes. Never remove an input volume.
export function invalidateRegistrationResults(directory: string, labelsOnly: boolean) {
  rmSync(resolve(directory, "native-web", "manifest.json"), { force: true });
  for (const folder of ["regions", "detailed-regions"]) {
    const meshes = resolve(directory, "native-web", folder);
    if (existsSync(meshes)) for (const entry of readdirSync(meshes, { withFileTypes: true })) {
      if (entry.isFile() && /^\d+(?:-(?:left|right))?\.glb(?:\.part)?$/.test(entry.name)) rmSync(resolve(meshes, entry.name));
    }
  }
  if (labelsOnly) return;
  rmSync(resolve(directory, "native-web", "native-hemispheres.json"), { force: true });
  for (const file of ["registration_manifest.json", "qc-web/manifest.json", "web/manifest.json"]) {
    rmSync(resolve(directory, file), { force: true });
  }
  const maps = resolve(directory, "native-connectivity");
  if (existsSync(maps)) for (const entry of readdirSync(maps, { withFileTypes: true })) {
    if (entry.isDirectory() && /^\d+$/.test(entry.name)) rmSync(resolve(maps, entry.name, "web", "manifest.json"), { force: true });
  }
}
