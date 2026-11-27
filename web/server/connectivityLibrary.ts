import { existsSync, readFileSync, readdirSync, renameSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { AllenConnectivityExperiment } from "./allenApi";

export const CONNECTIVITY_RESOLUTION_UM = 25;
export const CONNECTIVITY_VOLUME_RESOLUTION_UM = 50;
export const CONNECTIVITY_PREPARATION_VERSION = 3;

export function nativeConnectivityMatchesSource(
  native: { experiment_id?: number; source_resolution_um?: number },
  source: { experiment_id?: number; resolution_um?: number },
): boolean {
  return native.experiment_id === source.experiment_id
    && (native.source_resolution_um ?? 50) === source.resolution_um;
}

function currentQuality(manifest: Record<string, unknown>): boolean {
  return manifest.resolution_um === CONNECTIVITY_RESOLUTION_UM
    && manifest.volume_resolution_um === CONNECTIVITY_VOLUME_RESOLUTION_UM
    && manifest.preparation_version === CONNECTIVITY_PREPARATION_VERSION
    && manifest.overlay_format === "png";
}

export function readConnectivityManifest(path: string | null, id: number | null) {
  if (!path || !id) return null;
  try {
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    return manifest?.experiment_id === id ? manifest : null;
  } catch { return null; }
}

export function hasCurrentConnectivityQuality(root: string, id: number): boolean {
  try {
    return currentQuality(JSON.parse(readFileSync(resolve(root, String(id), "web/manifest.json"), "utf8")));
  } catch { return false; }
}

export type DownloadedExperiment = {
  id: number;
  finishedAt: string;
  metadata: AllenConnectivityExperiment | null;
};

const readinessCache = new Map<string, {
  signature: string;
  expiresAt: number;
  entry: DownloadedExperiment;
}>();
const libraryCache = new Map<string, { expiresAt: number; entries: DownloadedExperiment[] }>();

export function invalidateConnectivityLibrary(root: string, id?: number) {
  const directory = resolve(root);
  libraryCache.delete(directory);
  if (id !== undefined) {
    readinessCache.delete(resolve(directory, String(id)));
  } else {
    for (const key of readinessCache.keys()) {
      if (key.startsWith(directory + sep)) readinessCache.delete(key);
    }
  }
}

export function readExperimentMetadata(root: string, id: number): AllenConnectivityExperiment | null {
  try {
    const metadata = JSON.parse(readFileSync(resolve(root, String(id), "metadata.json"), "utf8"));
    return metadata.id === id ? metadata : null;
  } catch {
    return null;
  }
}

function inspectExperiment(root: string, id: number, pending: boolean): DownloadedExperiment | null {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const key = resolve(root, String(id));
  try {
    const web = resolve(root, String(id), "web");
    const path = resolve(web, pending ? "manifest.pending.json" : "manifest.json");
    const manifestStat = statSync(path);
    const volumeStats = ["projection", "injection"].map((layer) => statSync(resolve(web, "volumes", `${layer}.bin`)));
    const signature = [manifestStat, ...volumeStats].map((stat) => `${stat.mtimeMs}:${stat.size}`).join("|");
    const cached = readinessCache.get(key);
    if (!pending && cached && cached.signature === signature && cached.expiresAt > Date.now()) {
      readinessCache.delete(key);
      readinessCache.set(key, cached);
      return cached.entry;
    }
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    if (manifest.experiment_id !== id || ![25, 50].includes(manifest.resolution_um) || (pending && !currentQuality(manifest))) return null;
    const overlayFormat = manifest.overlay_format ?? "webp";
    if (overlayFormat !== "webp" && overlayFormat !== "png") return null;
    if (!Array.isArray(manifest.volume_shape) || manifest.volume_shape.length !== 3
      || !manifest.volume_shape.every((size: number) => Number.isSafeInteger(size) && size > 0)) return null;
    const volumeLength = manifest.volume_shape.reduce((a: number, b: number) => a * b, 1);
    if (volumeStats.some((s) => !s.isFile() || s.size !== volumeLength)) return null;
    for (const layer of ["projection", "injection"]) {
      for (const plane of ["coronal", "sagittal", "axial"]) {
        const count = manifest.slice_counts?.[plane];
        if (!Number.isSafeInteger(count) || count <= 0) return null;
        const directory = resolve(web, "overlays", layer, plane);
        const names = new Set(readdirSync(directory, { withFileTypes: true }).filter((file) => file.isFile()).map((file) => file.name));
        if (names.size < count) return null;
        for (let index = 0; index < count; index += 1) {
          if (!names.has(`${plane}-${String(index).padStart(3, "0")}.${overlayFormat}`)) return null;
        }
      }
    }
    const entry = { id, finishedAt: manifestStat.mtime.toISOString(), metadata: readExperimentMetadata(root, id) };
    if (pending) return entry;
    readinessCache.set(key, { signature, expiresAt: Date.now() + 60_000, entry });
    while (readinessCache.size > 256) readinessCache.delete(readinessCache.keys().next().value!);
    return entry;
  } catch {
    readinessCache.delete(key);
    return null;
  }
}

export function readyExperiment(root: string, id: number) {
  return inspectExperiment(root, id, false);
}

export function publishExperiment(root: string, id: number) {
  const result = inspectExperiment(root, id, true);
  if (!result) throw new Error("Experiment preparation did not produce complete slices and 3D volumes. Please retry.");
  const web = resolve(root, String(id), "web");
  renameSync(resolve(web, "manifest.pending.json"), resolve(web, "manifest.json"));
  invalidateConnectivityLibrary(root, id);
}

export function latestReadyExperiment(root: string) {
  if (!existsSync(root)) return null;
  invalidateConnectivityLibrary(root);
  const candidates = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^[1-9]\d*$/.test(entry.name))
    .flatMap(({ name }) => {
      try {
        const stat = statSync(resolve(root, name, "web/manifest.json"));
        return stat.isFile() ? [{ id: Number(name), time: stat.mtimeMs }] : [];
      } catch { return []; }
    })
    .sort((a, b) => b.time - a.time);
  for (const { id } of candidates) {
    const ready = readyExperiment(root, id);
    if (ready) return ready;
  }
  return null;
}

export function downloadedExperiments(root: string): DownloadedExperiment[] {
  const key = resolve(root);
  const cached = libraryCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.entries;
  if (!existsSync(root)) return [];
  const entries = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
    .map((entry) => readyExperiment(root, Number(entry.name)))
    .filter((entry): entry is DownloadedExperiment => entry !== null)
    .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  libraryCache.set(key, { expiresAt: Date.now() + 2_000, entries });
  while (libraryCache.size > 4) libraryCache.delete(libraryCache.keys().next().value!);
  return entries;
}
