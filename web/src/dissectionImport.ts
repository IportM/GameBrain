export type MeshFile = { name: string; size: number };
export function normalizeMeshStage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.trim().toLowerCase().match(/^([0-9]{1,2})([a-z]?)$/);
  if (!match || Number(match[1]) === 0) return null;
  return match[1].padStart(2, "0") + match[2];
}
export function suggestedMeshStage(files: MeshFile[]) {
  const meshes = files.filter((file) => /\.(obj|glb)$/i.test(file.name));
  if (meshes.length !== 1) return "";
  const stem = meshes[0].name.replace(/\.(obj|glb)$/i, "");
  const explicit = [...stem.matchAll(/(?:^|[_-])(?:epo|stage|step)[_-]?([0-9]{1,2}[a-z]?)(?=[_.-]|$)/gi)]
    .map((match) => normalizeMeshStage(match[1]));
  const candidates = new Set(explicit.filter((value): value is string => value !== null));
  if (candidates.size === 1) return [...candidates][0];
  return candidates.size ? "" : normalizeMeshStage(stem) ?? "";
}
export type MeshTimings = {
  version: 1; upload_seconds: number; preparation_seconds?: number; python_seconds?: number;
  publication_seconds?: number; total_seconds?: number;
  stages: { name: string; seconds: number; completed: boolean }[];
};
export function meshTimingLog(timings?: MeshTimings) {
  if (!timings) return [];
  const line = (name: string, value: number | undefined) => value === undefined ? [] : [`[TIME] ${name}: ${value.toFixed(3)} s`];
  return ["--- Timing summary (wall time) ---",
    ...line("Upload (receive + disk write)", timings.upload_seconds),
    ...timings.stages.map((stage) => `[TIME] ${stage.name}: ${stage.seconds.toFixed(3)} s${stage.completed ? "" : " (interrupted)"}`),
    ...line("Python measured total", timings.python_seconds),
    ...line("Preparation process (includes Python startup)", timings.preparation_seconds),
    ...line("Publish prepared surface", timings.publication_seconds),
    ...line("Server elapsed (includes gaps between requests)", timings.total_seconds),
    "Totals include the detailed steps above; do not add them together."];
}
export const MAX_MESH_BYTES = 2_000_000_000;
export function validateMeshFiles(files: MeshFile[]) {
  if (!files.length) return "Choose a mesh and its associated files.";
  if (files.length > 32) return "Select no more than 32 files.";
  const names = new Set<string>();
  let bytes = 0;
  for (const file of files) {
    if (!file.name || file.name.length > 200 || /[\\/:*?"<>|\x00-\x1f]/.test(file.name) || /^\.+$/.test(file.name)) return "File names must not contain folders or reserved characters.";
    const key = file.name.toLowerCase();
    if (names.has(key)) return "Selected file names must be unique.";
    names.add(key);
    if (!/\.(obj|mtl|jpe?g|png|glb)$/i.test(file.name)) return "Supported files: OBJ, MTL, JPG, PNG or a self-contained GLB.";
    if (!Number.isSafeInteger(file.size) || file.size <= 0) return "Empty or invalid files cannot be imported.";
    bytes += file.size;
  }
  if (bytes > MAX_MESH_BYTES) return "Select no more than 2 GB in total.";
  const glbs = files.filter((file) => /\.glb$/i.test(file.name));
  if (glbs.length) return files.length === 1 ? "" : "Select a GLB alone, without other files.";
  if (files.filter((file) => /\.obj$/i.test(file.name)).length !== 1) return "Select one OBJ per import.";
  if (!files.some((file) => /\.mtl$/i.test(file.name))) return "Missing MTL: also select the OBJ's material file.";
  if (!files.some((file) => /\.(jpe?g|png)$/i.test(file.name))) return "Missing texture: also select the matching JPG or PNG.";
  return "";
}
