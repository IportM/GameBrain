export type DissectionAnnotationRegion = { id: number; source_label: string; name: string; acronym: string; color: string; points: number; triangles: number; source_points?: number };
export type DissectionAnnotationSurface = { bytes: number; region_ids: number[]; visual_only: true; method: "nearest-source-to-face-centers";
  color_method?: "matched-source-point-rgba";
  mapped_triangles: number; total_triangles: number; distance_limit_source_units: number; source_model_bytes: number; source_file_sha256: string };
export type DissectionAnnotationLayer = { preparation_version: 1 | 2 | 3 | 4; specimen: BradiphoSpecimenId; atlas: string; epoch: string; bytes: number;
  atlas_name?: string; source_sha256?: string;
  surface?: DissectionAnnotationSurface | null; surface_source_sha256?: string | null;
  sampling?: { method: "voxel-grid-source-representatives"; point_budget: number; source_points: number; display_points: number };
  regions: DissectionAnnotationRegion[]; coordinates: "source-unchanged"; colors: "srgb8" };
export type DissectionAnnotationAtlas = { id: string; name: string; epochs: { epoch: string; bytes: number; revision: string; model_url: string; manifest_url: string }[] };

export function annotationAtSurface(intersections: { distance: number; object: { userData: Record<string, unknown> } }[], frontDistance: number, tolerance: number): number | null {
  const hit = intersections.find((entry) => Number.isSafeInteger(entry.object.userData.bradipho_region_id) && Math.abs(entry.distance - frontDistance) <= tolerance);
  return hit ? hit.object.userData.bradipho_region_id as number : null;
}

export function validDissectionAnnotationLayer(value: unknown): value is DissectionAnnotationLayer {
  const layer = value as DissectionAnnotationLayer | null;
  return Boolean((layer?.preparation_version === 1 || layer?.preparation_version === 2 || layer?.preparation_version === 3 || layer?.preparation_version === 4) && bradiphoSpecimen(layer.specimen) && layer.coordinates === "source-unchanged" && layer.colors === "srgb8"
    && typeof layer.atlas === "string" && typeof layer.epoch === "string" && Number.isSafeInteger(layer.bytes) && layer.bytes > 0 && layer.bytes <= 256 * 1024 ** 2
    && Array.isArray(layer.regions) && layer.regions.length > 0 && layer.regions.length <= 4096
    && new Set(layer.regions.map((region) => region?.id)).size === layer.regions.length
    && (layer.preparation_version === 1 || (layer.sampling?.method === "voxel-grid-source-representatives"
      && Number.isSafeInteger(layer.sampling.point_budget) && layer.sampling.point_budget > 0
      && Number.isSafeInteger(layer.sampling.display_points) && layer.sampling.display_points > 0 && Number.isSafeInteger(layer.sampling.source_points) && layer.sampling.source_points >= layer.sampling.display_points
      && layer.regions.reduce((count, region) => count + (region?.points ?? NaN), 0) === layer.sampling.display_points))
    && layer.regions.every((region) => Number.isSafeInteger(region?.id) && region.id > 0 && typeof region.name === "string" && region.name.length <= 200
      && typeof region.source_label === "string" && typeof region.acronym === "string" && /^#[0-9a-f]{6}$/i.test(region.color)
      && Number.isSafeInteger(region.points) && region.points > 0 && Number.isSafeInteger(region.triangles) && region.triangles >= 0)
    && (!layer.surface || (layer.surface.visual_only === true && layer.surface.method === "nearest-source-to-face-centers"
      && (layer.preparation_version !== 4 || layer.surface.color_method === "matched-source-point-rgba")
      && Number.isSafeInteger(layer.surface.bytes) && layer.surface.bytes > 0 && layer.surface.bytes <= 256 * 1024 ** 2
      && Array.isArray(layer.surface.region_ids) && layer.surface.region_ids.length > 0
      && new Set(layer.surface.region_ids).size === layer.surface.region_ids.length && layer.surface.region_ids.every((id) => layer.regions.some((region) => region.id === id))
      && Number.isSafeInteger(layer.surface.mapped_triangles) && layer.surface.mapped_triangles > 0 && Number.isSafeInteger(layer.surface.total_triangles) && layer.surface.total_triangles >= layer.surface.mapped_triangles
      && Number.isFinite(layer.surface.distance_limit_source_units) && layer.surface.distance_limit_source_units > 0
      && Number.isSafeInteger(layer.surface.source_model_bytes) && layer.surface.source_model_bytes > 0 && typeof layer.surface.source_file_sha256 === "string")));
}
import { bradiphoSpecimen, type BradiphoSpecimenId } from "./bradiphoSpecimens";
