export const BRADIPHO_TRACT_COLLECTIONS = ["AG", "HCP842", "SCIL", "SLS"] as const;
export const BRADIPHO_TRACT_ENDPOINT = "/api/dissection/reference/bradipho-01/tractography";
export type BundleQuality = "preview" | "full";
export type BundlePreview = {
  bytes: number; vertices: number; triangles: number; bounds: [number[], number[]];
  target_triangles: number; source_sha256: string; simplified: boolean;
  method: "quadric-edge-collapse"; visual_only: true; model_url?: string;
  algorithm_version?: 1 | 2 | 3;
};
export type DissectionBundle = {
  preparation_version: 1; specimen: BradiphoSpecimenId; collection: string; bundle: string;
  source_file: string; source_sha256: string; bytes: number; vertices: number; triangles: number;
  bounds: [number[], number[]]; coordinates: "source-unchanged"; colors: "srgb8";
  geometry: "triangle-surface"; units: "unspecified"; model_url?: string; preview?: BundlePreview; display_quality?: BundleQuality;
};
export const bundleKey = (bundle: DissectionBundle) => `${bundle.collection}/${bundle.bundle}`;
export function validDissectionBundle(value: unknown): value is DissectionBundle {
  if (!value || typeof value !== "object") return false;
  const b = value as DissectionBundle;
  const specimen = bradiphoSpecimen(b.specimen);
  return b.preparation_version === 1 && !!specimen
    && (BRADIPHO_TRACT_COLLECTIONS as readonly string[]).includes(b.collection)
    && typeof b.bundle === "string" && /^[A-Za-z0-9_-]+$/.test(b.bundle)
    && b.source_file === `${specimen.source}_${b.collection}_tractography_${b.bundle}.ply`
    && typeof b.source_sha256 === "string" && /^[a-f0-9]{64}$/.test(b.source_sha256)
    && Number.isSafeInteger(b.bytes) && b.bytes > 0 && b.bytes <= 512 * 1024 ** 2
    && Number.isSafeInteger(b.vertices) && b.vertices > 0 && b.vertices <= 15_000_000
    && Number.isSafeInteger(b.triangles) && b.triangles > 0 && b.triangles <= 15_000_000
    && b.coordinates === "source-unchanged" && b.colors === "srgb8"
    && b.geometry === "triangle-surface" && b.units === "unspecified"
    && Array.isArray(b.bounds) && b.bounds.length === 2
    && b.bounds.every((row) => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite))
    && b.bounds[0].every((v, i) => v <= b.bounds[1][i])
    && (b.preview === undefined || validBundlePreview(b.preview, b));
}
function validBundlePreview(p: BundlePreview, b: DissectionBundle) {
  return p !== null && typeof p === "object" && Number.isSafeInteger(p.bytes) && p.bytes > 0 && p.bytes <= 512 * 1024 ** 2
    && Number.isSafeInteger(p.vertices) && p.vertices > 0 && p.vertices <= 15_000_000
    && Number.isSafeInteger(p.triangles) && p.triangles > 0 && p.triangles <= b.triangles
    && Number.isSafeInteger(p.target_triangles) && p.target_triangles >= 100 && p.target_triangles <= 500_000
    && p.source_sha256 === b.source_sha256 && typeof p.simplified === "boolean"
    && (p.algorithm_version === undefined || p.algorithm_version === 1 || p.algorithm_version === 2 || p.algorithm_version === 3)
    && p.simplified === (p.triangles < b.triangles) && p.visual_only === true && p.method === "quadric-edge-collapse"
    && Array.isArray(p.bounds) && p.bounds.length === 2
    && p.bounds.every((row) => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite))
    && p.bounds[0].every((v, i) => v <= p.bounds[1][i]);
}
export function bundlePreviewWithinSource(b: DissectionBundle) {
  if (!b.preview) return false;
  const tolerance = Math.max(...b.bounds[0].map((v, i) => b.bounds[1][i] - v)) * 1e-6 + 1e-12;
  return b.preview.bounds[0].every((v, i) => v >= b.bounds[0][i] - tolerance)
    && b.preview.bounds[1].every((v, i) => v <= b.bounds[1][i] + tolerance);
}
export function bundleForQuality(bundle: DissectionBundle, quality: BundleQuality): DissectionBundle {
  const preview = quality === "preview" ? bundle.preview : undefined;
  return preview ? { ...bundle, bytes: preview.bytes, vertices: preview.vertices, triangles: preview.triangles, bounds: preview.bounds, model_url: preview.model_url, display_quality: "preview" }
    : { ...bundle, display_quality: "full" };
}
// Conservative CPU + GPU + parsing estimate, not a measured browser memory value.
export const estimatedBundleMemory = (b: DissectionBundle) => 3 * (b.vertices * 40 + b.triangles * 12);
export function canSelectBundle(current: DissectionBundle[], next: DissectionBundle, loadedGeometryBytes: Record<string, number> = {}) {
  return current.reduce((sum, b) => {
    const bytes = loadedGeometryBytes[bundleKey(b)];
    // Loaded arrays are counted exactly; GPU residency and margin remain estimates.
    const estimate = Number.isSafeInteger(bytes) && bytes > 0 ? Math.max(bytes * 3, 1024 ** 2) : estimatedBundleMemory(b);
    return sum + estimate;
  }, estimatedBundleMemory(next)) <= 1.5 * 1024 ** 3;
}
export function selectBundleCollection(bundles: DissectionBundle[], selected: string[], collection: string, visible: boolean, loadedGeometryBytes: Record<string, number> = {}) {
  if (!visible) return { selected: selected.filter((key) => !bundles.some((b) => b.collection === collection && bundleKey(b) === key)), skipped: 0 };
  const active = bundles.filter((b) => selected.includes(bundleKey(b)));
  const next = [...selected];
  let skipped = 0;
  for (const bundle of bundles) {
    if (bundle.collection !== collection || selected.includes(bundleKey(bundle))) continue;
    if (canSelectBundle(active, bundle, loadedGeometryBytes)) { active.push(bundle); next.push(bundleKey(bundle)); }
    else skipped++;
  }
  return { selected: next, skipped };
}
import { bradiphoSpecimen, type BradiphoSpecimenId } from "./bradiphoSpecimens";
