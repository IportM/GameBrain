import { Matrix4, Plane, Vector3 } from "three";
import { majorRegionIdFor, type DetailedAnnotationStructure } from "./detailedAnnotations";
import { nativeVoxelOffset } from "./nativeRegionGeometry";
import type { Hemisphere } from "./regionSelection";

type Hit = { point: Vector3; object: { userData: Record<string, unknown> } };
type Pick = { id: number; detailed: boolean; hemisphere?: Hemisphere };

/** Use the nearest visible anatomical surface, not the highlighted overlay. */
export function pickNativeRegion(hits: readonly Hit[], direction: Vector3, context: {
  labels: Uint32Array; shape: number[]; spacing: number[]; inverse: Matrix4; center: Vector3;
  clipping: Plane | null; wholeBrainVisible: boolean; isolated: boolean; mask: Uint8Array | null;
  structures: ReadonlyMap<number, DetailedAnnotationStructure>;
  hemispheres?: Uint8Array;
}): Pick | null {
  const { labels, shape, spacing, inverse, center, clipping, wholeBrainVisible, isolated, mask, structures } = context;
  const axis = { coronal: 1, sagittal: 0, axial: 2 };
  const side = (offset: number) => context.hemispheres ? { hemisphere: (context.hemispheres[offset] === 1 ? "left" : context.hemispheres[offset] === 2 ? "right" : "both") as Hemisphere } : {};
  for (const hit of hits) {
    const metadata = hit.object.userData;
    if (clipping && !metadata.nativeHighlighted && clipping.distanceToPoint(hit.point) < -1e-5) continue;
    const voxel = hit.point.clone().add(center).applyMatrix4(inverse);
    if (metadata.nativeSlice && !isolated) {
      const cap = metadata.nativeSlice as { plane: keyof typeof axis; index: number; masked: boolean };
      voxel.setComponent(axis[cap.plane], cap.index);
      const offset = nativeVoxelOffset(shape, voxel.toArray());
      if (offset === null || (cap.masked && !mask?.[offset])) continue;
      return labels[offset] ? { id: labels[offset], detailed: true, ...side(offset) } : null;
    }
    if (metadata.nativeEnvelope && wholeBrainVisible && !isolated) {
      const stepMm = Math.min(...spacing) * .45;
      const step = direction.clone().multiplyScalar(stepMm);
      const stepVoxel = hit.point.clone().add(step).add(center).applyMatrix4(inverse).sub(voxel);
      const limit = Math.max(...shape.map((count, i) => count * spacing[i])) * 2 / stepMm;
      for (let distance = 0; distance < limit; distance++) {
        const offset = nativeVoxelOffset(shape, [voxel.x + stepVoxel.x * distance, voxel.y + stepVoxel.y * distance, voxel.z + stepVoxel.z * distance]);
        if (offset === null || !labels[offset]) continue;
        if (clipping && clipping.distanceToPoint(hit.point.clone().addScaledVector(step, distance)) < 0) continue;
        const structure = structures.get(labels[offset]);
        const major = structure ? majorRegionIdFor(structure) : null;
        if (major !== null) return { id: major, detailed: false, ...side(offset) };
      }
      return null;
    }
    if (metadata.nativeRegionId && (!wholeBrainVisible || isolated)) {
      return { id: metadata.nativeRegionId as number, detailed: true, ...(metadata.nativeHemisphere ? { hemisphere: metadata.nativeHemisphere as Hemisphere } : {}) };
    }
  }
  return null;
}
