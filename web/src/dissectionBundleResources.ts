import { BufferAttribute, Color, Mesh, type BufferGeometry, type Group } from "three";

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function compactBundleColors(geometry: BufferGeometry, signal: AbortSignal) {
  const colors = geometry.getAttribute("color"), positions = geometry.getAttribute("position");
  if (!colors || colors.count !== positions.count || colors.count === 0 || ![3, 4].includes(colors.itemSize)) throw new Error("Missing source bundle colors.");
  const channels = colors.itemSize;
  const rgba = [colors.getX(0), colors.getY(0), colors.getZ(0), channels === 4 ? colors.getW(0) : 1];
  let uniform = true;
  for (let i = 0; i < colors.count; i++) {
    if (colors.getX(i) !== rgba[0] || colors.getY(i) !== rgba[1] || colors.getZ(i) !== rgba[2] || (channels === 4 && colors.getW(i) !== rgba[3])) { uniform = false; break; }
    if (i % 131072 === 131071) { await yieldToBrowser(); signal.throwIfAborted(); }
  }
  signal.throwIfAborted();
  if (uniform) {
    // One exact material colour replaces repeated per-vertex RGBA, including alpha.
    geometry.deleteAttribute("color");
    return { color: new Color().setRGB(rgba[0], rgba[1], rgba[2]).convertSRGBToLinear(), vertexColors: false, alpha: rgba[3], sourceAlpha: rgba[3] < 1 };
  }
  const linear = new Float32Array(colors.count * channels), color = new Color();
  let alpha = false;
  for (let i = 0; i < colors.count; i++) {
    color.setRGB(colors.getX(i), colors.getY(i), colors.getZ(i)).convertSRGBToLinear().toArray(linear, i * channels);
    if (channels === 4) { linear[i * channels + 3] = colors.getW(i); alpha ||= colors.getW(i) < 1; }
    if (i % 131072 === 131071) { await yieldToBrowser(); signal.throwIfAborted(); }
  }
  signal.throwIfAborted();
  // BufferAttribute retains this array; Float32BufferAttribute would copy it again.
  geometry.setAttribute("color", new BufferAttribute(linear, channels));
  return { color: new Color(1, 1, 1), vertexColors: true, alpha: 1, sourceAlpha: alpha };
}

let pending: Promise<unknown> = Promise.resolve();
export function bundleGeometryBytes(scene: Group) {
  const buffers = new Set<ArrayBufferLike>();
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry as BufferGeometry;
    for (const attribute of Object.values(geometry.attributes)) {
      const array = attribute instanceof BufferAttribute ? attribute.array : attribute.data.array;
      buffers.add(array.buffer);
    }
    if (geometry.index) buffers.add(geometry.index.array.buffer);
  });
  return [...buffers].reduce((sum, buffer) => sum + buffer.byteLength, 0);
}

export function withBundleLoadSlot<T>(signal: AbortSignal, load: () => Promise<T>): Promise<T> {
  const task = pending.then(() => { signal.throwIfAborted(); return load(); });
  // Keep the slot until decoding/conversion finishes, even after cancellation.
  pending = task.catch(() => undefined);
  return task;
}
