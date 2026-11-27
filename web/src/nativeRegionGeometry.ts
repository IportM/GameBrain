/** Imported annotation meshes use centered (-Y, -Z, X) axes in micrometres.
 * Native scenes use centered RAS world coordinates in millimetres. */
export function nativeRegionMatrix(direction: number[][]): number[] {
  if (direction.length !== 3 || direction.some((row) => row.length !== 3 || row.some((v) => !Number.isFinite(v)))) {
    throw new Error("Invalid registered atlas orientation.");
  }
  return [...direction.flatMap((row, i) => {
    const ras = i < 2 ? -1 : 1;
    return [-ras * row[1] / 1000, -ras * row[2] / 1000, ras * row[0] / 1000, 0];
  }), 0, 0, 0, 1];
}

export function nativeVoxelOffset(shape: number[], voxel: number[]): number | null {
  const coordinates = voxel.map(Math.round);
  if (coordinates.some((value, axis) => !Number.isFinite(value) || value < 0 || value >= shape[axis])) return null;
  return (coordinates[0] * shape[1] + coordinates[1]) * shape[2] + coordinates[2];
}
