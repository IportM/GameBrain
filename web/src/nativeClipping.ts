import { Matrix4, Plane, Vector3 } from "three";

export function nativeCutFaceIndices(positions: number[], clipping: Plane | null) {
  const a = new Vector3().fromArray(positions, 0);
  const normal = new Vector3().fromArray(positions, 3).sub(a)
    .cross(new Vector3().fromArray(positions, 6).sub(a));
  // The positive half is retained: the cut face points toward the removed half.
  return clipping && normal.dot(clipping.normal) > 0 ? [0, 2, 1, 2, 3, 1] : [0, 1, 2, 2, 1, 3];
}

export function nativeClippingPlane(affine: number[][], shape: number[], axis: number, index: number, flipped: boolean) {
  const matrix = new Matrix4().set(...affine.flat() as Parameters<Matrix4["set"]>);
  const center = new Vector3((shape[0] - 1) / 2, (shape[1] - 1) / 2, (shape[2] - 1) / 2).applyMatrix4(matrix);
  const normal = new Vector3().setComponent(axis, flipped ? -1 : 1);
  const plane = new Plane(normal, flipped ? index : -index).applyMatrix4(matrix);
  return plane.translate(center.negate());
}
