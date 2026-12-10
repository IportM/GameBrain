export type MeshFile = { name: string; size: number };
export type MeshEpoch = { mesh: string; stage: string };
export type MeshEpochResult = MeshEpoch & { status: "pending" | "running" | "completed" | "failed" };
export function meshEpochs(files: MeshFile[]): MeshEpoch[] {
  return files.filter((file) => /\.(obj|glb)$/i.test(file.name))
    .map((file) => ({ mesh: file.name, stage: suggestedMeshStage([file]) }));
}
export function validateMeshBatch(files: MeshFile[], epochs: MeshEpoch[], existing: string[] = []) {
  if (!epochs.length || epochs.length > 32) return "Select between 1 and 32 epochs.";
  if (files.length > 128 || files.reduce((total, file) => total + file.size, 0) > 16_000_000_000) return "Select no more than 128 files and 16 GB per batch.";
  const names = new Set(files.map((file) => file.name?.toLowerCase()));
  if (names.size !== files.length) return "Selected file names must be unique.";
  const meshes = files.filter((file) => /\.(obj|glb)$/i.test(file.name));
  if (meshes.length !== epochs.length || new Set(epochs.map((epoch) => epoch.mesh)).size !== epochs.length) return "Assign each mesh to exactly one epoch.";
  const ids = new Set<string>();
  for (const epoch of epochs) {
    if (!meshes.some((file) => file.name === epoch.mesh)) return "An epoch references a missing mesh.";
    const id = normalizeMeshStage(epoch.stage);
    if (!id) return "Enter an epoch from 01 to 99, optionally followed by one letter (e.g. 08b).";
    if (ids.has(id)) return `Epoch ${id} is listed more than once.`;
    if (existing.includes(id)) return `Epoch ${id} already exists. Choose another epoch.`;
    ids.add(id);
    const bundle = files.filter((file) => file.name === epoch.mesh || (!/\.(obj|glb)$/i.test(file.name) && /\.obj$/i.test(epoch.mesh)));
    const error = validateMeshFiles(bundle, 128);
    if (error) return `${epoch.mesh}: ${error}`;
  }
  if (files.some((file) => !/\.(obj|mtl|jpe?g|png|glb)$/i.test(file.name))) return "Unsupported associated file.";
  if (!meshes.some((file) => /\.obj$/i.test(file.name)) && files.length !== meshes.length) return "GLB files must be self-contained; do not select associated files.";
  return "";
}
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
  const explicit = [...stem.matchAll(/(?:^|[_-])(?:epoch|epo|stage|step)[_-]?([0-9]{1,2}[a-z]?)(?=[_.-]|$)/gi)]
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
export function validateMeshFiles(files: MeshFile[], maxFiles = 32) {
  if (!files.length) return "Choose a mesh and its associated files.";
  if (files.length > maxFiles) return `Select no more than ${maxFiles} files.`;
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
