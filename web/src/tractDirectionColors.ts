export type TractColorMode = "direction" | "bundle";

// Absolute local tangents in physical RAS coordinates, independent of camera and travel direction.
export function tractDirectionColors(positions: Float32Array, offsets: Uint32Array) {
  const colors = new Uint8Array(positions.length);
  for (let line = 0; line < offsets.length - 1; line++) {
    const first = offsets[line], last = offsets[line + 1] - 1;
    for (let point = first; point <= last; point++) {
      let a = Math.max(first, point - 1) * 3, b = Math.min(last, point + 1) * 3;
      let x = positions[b] - positions[a], y = positions[b + 1] - positions[a + 1], z = positions[b + 2] - positions[a + 2];
      let length = Math.hypot(x, y, z);
      if (length < 1e-12) {
        a = point * 3; b = (point < last ? point + 1 : Math.max(first, point - 1)) * 3;
        x = positions[b] - positions[a]; y = positions[b + 1] - positions[a + 1]; z = positions[b + 2] - positions[a + 2];
        length = Math.hypot(x, y, z);
      }
      const scale = length > 0 ? 255 / length : 0;
      colors[point * 3] = Math.round(Math.abs(x) * scale);
      colors[point * 3 + 1] = Math.round(Math.abs(y) * scale);
      colors[point * 3 + 2] = Math.round(Math.abs(z) * scale);
    }
  }
  return colors;
}

// Canvas uses sRGB bytes; Three vertex attributes must contain linear RGB.
const linear = Uint8Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return Math.round(255 * (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4));
});
export function tractLinearColors(colors: Uint8Array) {
  return colors.map((value) => linear[value]);
}
