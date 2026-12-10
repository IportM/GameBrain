import { Matrix4, Vector3 } from "three";
import type { ConnectivityState, ImportedManifest } from "./data";

type Grid = NonNullable<ImportedManifest["native"]>;
export type NativeConnectivity = {
  manifest: ConnectivityState["nativeViewerManifest"];
  projectionUrl?: string; injectionUrl?: string; opacity: number; threshold: number;
};
export function nativeConnectivityMatchesGrid(manifest: NativeConnectivity["manifest"], grid: Grid) {
  return Boolean(manifest?.voxel_layout === "ras-native-v1"
    && Array.isArray(manifest.volume_shape) && manifest.volume_shape.length === 3 && manifest.volume_shape.every((value, i) => value === grid.shape[i])
    && Array.isArray(manifest.volume_affine_mm) && manifest.volume_affine_mm.length === 4 && manifest.volume_affine_mm.every((row, i) => Array.isArray(row) && row.length === 4
      && row.every((value, j) => Number.isFinite(value) && Math.abs(value - grid.affine_mm[i][j]) <= 1e-5 + Math.abs(grid.affine_mm[i][j]) * 1e-5)));
}
export function nativeConnectivityMatrix(grid: Grid) {
  const affine = new Matrix4().set(...grid.affine_mm.flat() as Parameters<Matrix4["set"]>);
  const middle = new Vector3(...grid.shape.map((n) => (n - 1) / 2) as [number, number, number]);
  const center = middle.clone().applyMatrix4(affine);
  return new Matrix4().makeTranslation(-center.x, -center.y, -center.z).multiply(affine)
    .multiply(new Matrix4().makeTranslation(middle.x, middle.y, middle.z));
}
