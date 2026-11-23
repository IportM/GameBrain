import { Material, type Object3D, type Vector2, type Vector3 } from "three";
import { ATLAS_SIZE_MM, MESH_CENTER_MM, sliceCount } from "./atlas";
import type { ConnectivityPixels } from "./connectivitySliceCache";

export type SceneHit = { object: Object3D; point: Vector3; distance: number; uv?: Vector2; face?: { materialIndex?: number } | null };

export function visibleSceneHit<T extends SceneHit>(hits: T[], slicePixelVisible: (hit: T) => boolean): T | null {
  const visible = hits.filter((hit) => {
    const data = hit.object.userData;
    if (!data.sliceSection && !data.wholeBrain && !data.subjectBrain && data.tooltipRegionId === undefined && data.regionId === undefined) return false;
    for (let object: Object3D | null = hit.object; object; object = object.parent) if (!object.visible) return false;
    const materials = (hit.object as Object3D & { material?: Material | Material[] }).material;
    const material = Array.isArray(materials) ? materials[hit.face?.materialIndex ?? 0] : materials;
    if (material && (!material.visible || material.opacity <= 0 || !material.colorWrite)) return false;
    if (material?.clippingPlanes?.some((plane) => plane.distanceToPoint(hit.point) < -1e-5)) return false;
    return !hit.object.userData.sliceSection || slicePixelVisible(hit);
  }).sort((left, right) => left.distance - right.distance);
  // Selected-region layer is rendered after a depth clear, so it is visually on top.
  return visible.find((hit) => (hit.object.layers.mask & 2) !== 0 && hit.object.userData.tooltipRegionId !== undefined)
    ?? visible[0] ?? null;
}

export function slicePixel(uv: Vector2, width: number, height: number) {
  return { x: Math.max(0, Math.min(width - 1, Math.floor(uv.x * width))),
    y: Math.max(0, Math.min(height - 1, Math.floor((1 - uv.y) * height))) };
}

export function sliceRegionAt(uv: Vector2, mask: ConnectivityPixels, regions: ReadonlyMap<number, number> | undefined): number | null {
  const pixel = slicePixel(uv, mask.width, mask.height);
  const offset = (pixel.y * mask.width + pixel.x) * 4;
  const value = mask.pixels[offset] | (mask.pixels[offset + 1] << 8) | (mask.pixels[offset + 2] << 16);
  return regions?.get(value) ?? null;
}

export function atlasSurfaceLocation(point: Vector3) {
  const ap = point.x + MESH_CENTER_MM[0], dv = -point.y + MESH_CENTER_MM[1], ml = -point.z + MESH_CENTER_MM[2];
  if (ap < 0 || ap >= ATLAS_SIZE_MM[0] || dv < 0 || dv >= ATLAS_SIZE_MM[1] || ml < 0 || ml >= ATLAS_SIZE_MM[2]) return null;
  return { index: Math.min(sliceCount("coronal", 25) - 1, Math.round(ap / 0.025)), horizontal: ml / ATLAS_SIZE_MM[2], vertical: dv / ATLAS_SIZE_MM[1] };
}
