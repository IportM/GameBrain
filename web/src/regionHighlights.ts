import { atlasSliceHemisphere, type Hemisphere } from "./regionSelection";
import type { SlicePlane } from "./atlas";

export type SliceHighlight = { maskValue: number; color: string; detailed: boolean; hemisphere?: Hemisphere };
type Mask = { width: number; height: number; pixels: Uint8ClampedArray };

export function withHoverHighlight(selected: readonly SliceHighlight[], preview: SliceHighlight | null): SliceHighlight[] {
  return preview ? [...selected, preview] : [...selected];
}

export function buildRegionHighlights(major: Mask | null, detailed: Mask | null, highlights: SliceHighlight[], location?: { plane: SlicePlane; index: number; sagittalCount: number }) {
  const hasDetailed = highlights.some((entry) => entry.detailed);
  const base = (hasDetailed ? detailed : major) ?? major ?? detailed;
  if (!base) return null;
  const read = (mask: Mask, x: number, y: number, rgb: boolean) => {
    const offset = (Math.floor(y * mask.height / base.height) * mask.width + Math.floor(x * mask.width / base.width)) * 4;
    return rgb ? mask.pixels[offset] | (mask.pixels[offset + 1] << 8) | (mask.pixels[offset + 2] << 16) : mask.pixels[offset];
  };
  const identities = new Int32Array(base.width * base.height);
  const palette: number[] = [];
  const selected = [...highlights.filter((entry) => !entry.detailed), ...highlights.filter((entry) => entry.detailed)];
  const majorKeys = new Map<string, number>(), detailedKeys = new Map<string, number>();
  selected.forEach((entry, index) => {
    for (const side of entry.hemisphere && entry.hemisphere !== "both" ? [entry.hemisphere] : ["left", "right"]) {
      (entry.detailed ? detailedKeys : majorKeys).set(`${entry.maskValue}:${side}`, index + 1);
    }
    palette.push(Number.parseInt(entry.color.slice(1), 16));
  });
  for (let y = 0; y < base.height; y++) for (let x = 0; x < base.width; x++) {
    const detailedId = detailed && detailedKeys.size ? read(detailed, x, y, true) : 0;
    const majorId = major && majorKeys.size ? read(major, x, y, false) : 0;
    const side = atlasSliceHemisphere(location?.plane ?? "coronal", x / base.width,
      location?.index ?? 0, location?.sagittalCount ?? 1);
    identities[y * base.width + x] = detailedKeys.get(`${detailedId}:${side}`) ?? majorKeys.get(`${majorId}:${side}`) ?? 0;
  }
  const pixels = new Uint8ClampedArray(base.width * base.height * 4);
  for (let y = 0; y < base.height; y++) for (let x = 0; x < base.width; x++) {
    const index = y * base.width + x;
    const id = identities[index];
    if (!id) continue;
    const boundary = [1, 2].some((distance) => x < distance || y < distance || x + distance >= base.width || y + distance >= base.height
      || identities[index - distance] !== id || identities[index + distance] !== id
      || identities[index - distance * base.width] !== id || identities[index + distance * base.width] !== id);
    if (!boundary) continue;
    const color = palette[id - 1], offset = index * 4;
    pixels[offset] = (color >> 16) & 255;
    pixels[offset + 1] = (color >> 8) & 255;
    pixels[offset + 2] = color & 255;
    pixels[offset + 3] = 235;
  }
  return { pixels, width: base.width, height: base.height };
}
