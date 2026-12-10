import type { ImportedManifest } from "./data";
import type { SlicePlane as Plane } from "./atlas";
import { regionHighlightEdges } from "./regionHighlights";
import { connectivityAlphaTable } from "./connectivitySliceCache";

type Grid = NonNullable<ImportedManifest["native"]>;
export type NativeSliceLayers = {
  mask?: Uint8Array; rgb?: Uint8Array;
  regions?: { labels: Uint32Array; colors: ReadonlyMap<number, string> };
  overlay?: { values: Float32Array; support: Uint32Array; blend: number };
  selection?: { labels: Uint32Array; colors: ReadonlyMap<number | string, number[]>; groups?: ReadonlyMap<number | string, number>; hemispheres?: Uint8Array };
  connectivity?: { projection?: Uint8Array; injection?: Uint8Array; opacity: number; threshold: number };
};

export function sliceSize(shape: number[], plane: Plane) {
  return plane === "sagittal" ? [shape[1], shape[2]] : plane === "coronal" ? [shape[0], shape[2]] : [shape[0], shape[1]];
}

export function sliceVoxel(shape: number[], plane: Plane, index: number, column: number, row: number) {
  return plane === "sagittal" ? [index, column, shape[2] - 1 - row]
    : plane === "coronal" ? [column, index, shape[2] - 1 - row] : [column, shape[1] - 1 - row, index];
}

export function sliceCanvas(volume: Float32Array, grid: Grid, plane: Plane, index: number, low: number, high: number,
  { mask, rgb, regions, overlay, selection, connectivity }: NativeSliceLayers = {}, canvas = document.createElement("canvas")) {
  const [width, height] = sliceSize(grid.shape, plane);
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d")!;
  const pixels = context.createImageData(width, height);
  const alphas = connectivity ? connectivityAlphaTable(connectivity.opacity, connectivity.threshold, true) : null;
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const [x, y, z] = sliceVoxel(grid.shape, plane, index, column, row);
    const voxel = (x * grid.shape[1] + y) * grid.shape[2] + z;
    const value = volume[voxel];
    const gray = Number.isFinite(value) ? Math.round(Math.max(0, Math.min(1, (value - low) / (high - low))) * 255) : 0;
    const offset = (row * width + column) * 4;
    pixels.data.set([rgb ? rgb[voxel * 3] : gray, rgb ? rgb[voxel * 3 + 1] : gray, rgb ? rgb[voxel * 3 + 2] : gray,
      !mask || mask[voxel] ? 255 : 0], offset);
    if (overlay?.support[voxel]) {
      const alpha = overlay.blend / 100;
      const intensity = Math.round(overlay.values[voxel] * 255);
      for (let channel = 0; channel < 3; channel++) {
        pixels.data[offset + channel] = Math.round(pixels.data[offset + channel] * (1 - alpha) + intensity * alpha);
      }
    }
    if (connectivity && pixels.data[offset + 3]) {
      const sample = x + grid.shape[0] * (y + grid.shape[1] * z);
      for (const kind of ["projection", "injection"] as const) {
        const signal = connectivity[kind]?.[sample] ?? 0;
        const alpha = alphas![signal] / 255;
        if (!alpha) continue;
        const strength = signal / 255;
        const color = kind === "projection" ? [35 + 205 * strength, 135 + 110 * strength, 150 - 95 * strength]
          : [255, 65 + 110 * (1 - strength), 55];
        for (let channel = 0; channel < 3; channel++) pixels.data[offset + channel] = Math.round(pixels.data[offset + channel] * (1 - alpha) + Math.floor(color[channel]) * alpha);
      }
    }
  }
  if (regions) {
    const at = (column: number, row: number) => {
      const [x, y, z] = sliceVoxel(grid.shape, plane, index, column, row);
      return regions.labels[(x * grid.shape[1] + y) * grid.shape[2] + z];
    };
    for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
      const id = at(column, row);
      if (id && (column === width - 1 || row === height - 1 || at(column + 1, row) !== id || at(column, row + 1) !== id)) {
        const color = parseInt((regions.colors.get(id) ?? "#a2aaa5").slice(1), 16);
        const offset = (row * width + column) * 4;
        for (let channel = 0; channel < 3; channel++) {
          const tint = color >> (16 - channel * 8) & 255;
          pixels.data[offset + channel] = Math.round(pixels.data[offset + channel] * .2 + tint * .8);
        }
      }
    }
  }
  if (selection) {
    const keys = new Map<number | string, number>();
    const groups = new Map<number, number>();
    const palette: number[] = [];
    for (const [key, color] of selection.colors) {
      const group = selection.groups?.get(key);
      let identity = group === undefined ? undefined : groups.get(group);
      if (identity === undefined) {
        identity = palette.push((color[0] << 16) | (color[1] << 8) | color[2]);
        if (group !== undefined) groups.set(group, identity);
      }
      keys.set(key, identity);
    }
    const identities = new Int32Array(width * height);
    for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
      const [x, y, z] = sliceVoxel(grid.shape, plane, index, column, row);
      const voxel = (x * grid.shape[1] + y) * grid.shape[2] + z;
      const id = selection.labels[voxel];
      const side = selection.hemispheres?.[voxel] === 1 ? "left" : "right";
      identities[row * width + column] = keys.get(`${id}:${side}`) ?? keys.get(id) ?? 0;
    }
    const edges = regionHighlightEdges(identities, width, height, palette, 1).pixels;
    for (let offset = 0; offset < edges.length; offset += 4) {
      const alpha = edges[offset + 3] / 255;
      if (!alpha) continue;
      for (let channel = 0; channel < 3; channel++) {
        pixels.data[offset + channel] = Math.round(pixels.data[offset + channel] * (1 - alpha) + edges[offset + channel] * alpha);
      }
    }
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}
