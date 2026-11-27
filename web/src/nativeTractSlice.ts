import { Matrix4 } from "three";

export type TractogramData = { positions: Float32Array; offsets: Uint32Array; colors?: Uint8Array };
export type TractSlicePlane = "coronal" | "sagittal" | "axial";

export function tractSliceSpacingMm(affine: number[][], plane: TractSlicePlane) {
  const inverse = new Matrix4().set(...affine.flat() as Parameters<Matrix4["set"]>).invert().elements;
  const axis = plane === "coronal" ? 1 : plane === "sagittal" ? 0 : 2;
  // Distance between parallel voxel planes, including oblique/sheared grids.
  return 1 / Math.hypot(inverse[axis], inverse[axis + 4], inverse[axis + 8]);
}

export function tractSliceBrightness(first: number, last: number, halfWidth: number) {
  const a = Math.abs(first), b = Math.abs(last);
  const meanDistance = first * last < 0 ? (a * a + b * b) / (2 * (a + b)) : (a + b) / 2;
  return Math.max(0, Math.min(1, 1 - meanDistance / halfWidth));
}

export function centeredWorldToVoxels(positions: Float32Array, affine: number[][], shape: number[]) {
  const m = new Matrix4().set(...affine.flat() as Parameters<Matrix4["set"]>).invert().elements;
  const center = shape.map((size) => (size - 1) / 2);
  // The input copy belongs to the worker, never to the live 3D geometry.
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    positions[i] = m[0] * x + m[4] * y + m[8] * z + center[0];
    positions[i + 1] = m[1] * x + m[5] * y + m[9] * z + center[1];
    positions[i + 2] = m[2] * x + m[6] * y + m[10] * z + center[2];
  }
  return positions;
}

export function tractSliceSegments(data: TractogramData, shape: number[], plane: TractSlicePlane, index: number, colors?: number[],
  options: { thicknessVoxels?: number; brightness?: number[] } = {}) {
  const axis = plane === "coronal" ? 1 : plane === "sagittal" ? 0 : 2;
  const horizontal = plane === "sagittal" ? 1 : 0;
  const vertical = plane === "axial" ? 1 : 2;
  const thickness = options.thicknessVoxels ?? 1;
  if (!Number.isFinite(thickness) || thickness <= 0) throw new Error("Invalid tractogram slab thickness.");
  const halfWidth = thickness / 2;
  const low = index - halfWidth, high = index + halfWidth;
  const output: number[] = [];
  const p = data.positions;
  for (let line = 0; line < data.offsets.length - 1; line++) {
    for (let point = data.offsets[line]; point < data.offsets[line + 1] - 1; point++) {
      const a = point * 3, b = a + 3;
      const depth = p[a + axis], delta = p[b + axis] - depth;
      let start = 0, end = 1;
      if (Math.abs(delta) < 1e-8) {
        if (depth < low || depth > high) continue;
      } else {
        const first = (low - depth) / delta, second = (high - depth) / delta;
        start = Math.max(0, Math.min(first, second));
        end = Math.min(1, Math.max(first, second));
        if (start > end) continue;
      }
      const dx = p[b + horizontal] - p[a + horizontal];
      const dy = p[b + vertical] - p[a + vertical];
      // Pixel centres match the anatomy canvas, including its vertical flip.
      output.push(p[a + horizontal] + dx * start + .5, shape[vertical] - .5 - p[a + vertical] - dy * start,
        p[a + horizontal] + dx * end + .5, shape[vertical] - .5 - p[a + vertical] - dy * end);
      options.brightness?.push(Math.round(255 * tractSliceBrightness(depth + delta * start - index, depth + delta * end - index, halfWidth)));
      if (colors && data.colors) {
        const t = (start + end) / 2;
        for (let channel = 0; channel < 3; channel++) colors.push(Math.round(data.colors[a + channel] * (1 - t) + data.colors[b + channel] * t));
      }
    }
  }
  return new Float32Array(output);
}
