import type { SlicePlane } from "./atlas";

export type NativeSlicePositions = {
  imageKey: string;
  indexes: Record<SlicePlane, number>;
};

export function nativeSliceCounts(shape: readonly number[]): Record<SlicePlane, number> {
  return { coronal: shape[1], sagittal: shape[0], axial: shape[2] };
}

// Resolve before rendering: an initial frame must never use Allen's larger indices.
export function resolveNativeSlicePositions(state: NativeSlicePositions | null, shape: readonly number[], imageKey: string) {
  const counts = nativeSliceCounts(shape);
  const indexes = state?.imageKey === imageKey ? state.indexes : null;
  return Object.fromEntries(Object.entries(counts).map(([plane, count]) => {
    const index = indexes?.[plane as SlicePlane];
    return [plane, index !== undefined && Number.isInteger(index) && index >= 0 && index < count
      ? index : Math.floor(count / 2)];
  })) as Record<SlicePlane, number>;
}
