import assert from "node:assert/strict";
import { test } from "node:test";
import { Matrix4, Plane, Vector3 } from "three";
import { compiledModule } from "./render-module.mjs";
const { pickNativeRegion } = await import(compiledModule(new URL("../src/nativeRegionPicking.ts", import.meta.url)));

const fine = { id: 10, path: [997, 315, 10] };
function context(changes = {}) {
  const labels = new Uint32Array(64);
  labels[(1 * 4 + 1) * 4 + 1] = 10;
  return { labels, shape: [4, 4, 4], spacing: [1, 1, 1], inverse: new Matrix4(), center: new Vector3(),
    clipping: null, wholeBrainVisible: true, isolated: false, mask: new Uint8Array(64).fill(1),
    structures: new Map([[10, fine]]), ...changes };
}
const hit = (point, data) => ({ point: new Vector3(...point), object: { userData: data } });
const ray = new Vector3(0, 0, -1);
const cap = hit([1, 1, 1], { nativeSlice: { plane: "coronal", index: 1, masked: true } });
const surface = hit([1, 1, 3], { nativeEnvelope: true });

test("a visible slice picks the detailed region, not an unrelated region behind it", () => {
  assert.deepEqual(pickNativeRegion([cap, surface], ray, context()), { id: 10, detailed: true });
});
test("a brain surface in front of the slice picks one of the twelve major regions", () => {
  assert.deepEqual(pickNativeRegion([surface, cap], ray, context()), { id: 315, detailed: false });
});
test("hover highlight meshes cannot steal the next pick from the underlying anatomy", () => {
  const highlight = hit([1, 1, 3], { nativeRegionId: 549 });
  assert.deepEqual(pickNativeRegion([highlight, cap], ray, context()), { id: 10, detailed: true });
  assert.deepEqual(pickNativeRegion([highlight], ray, context({ isolated: true, wholeBrainVisible: false })), { id: 549, detailed: true });
});
test("clipped-out surfaces and transparent slice pixels do not capture the pointer", () => {
  assert.equal(pickNativeRegion([cap, surface], ray, context({ clipping: new Plane(new Vector3(0, 0, 1), -2) })), null);
  const empty = context({ mask: new Uint8Array(64) });
  assert.equal(pickNativeRegion([cap], ray, empty), null);
});
test("visible unlabelled anatomy returns an empty pick instead of selecting through the slice", () => {
  const emptyCap = hit([0, 0, 0], { nativeSlice: { plane: "coronal", index: 0, masked: false } });
  assert.equal(pickNativeRegion([emptyCap, surface], ray, context()), null);
});

test("native 2D and 3D picks report the registered hemisphere even away from the subject midline", () => {
  const hemispheres = new Uint8Array(64).fill(2);
  assert.deepEqual(pickNativeRegion([cap], ray, context({ hemispheres })), { id: 10, detailed: true, hemisphere: "right" });
  assert.deepEqual(pickNativeRegion([surface], ray, context({ hemispheres })), { id: 315, detailed: false, hemisphere: "right" });
  hemispheres.fill(1);
  assert.equal(pickNativeRegion([surface], ray, context({ hemispheres })).hemisphere, "left");
});

test("an isolated highlighted region remains pickable on the removed side of the brain cut", () => {
  const region = hit([1, 1, 1], { nativeRegionId: 10, nativeHemisphere: "left", nativeHighlighted: true });
  assert.deepEqual(pickNativeRegion([region], ray, context({ isolated: true, wholeBrainVisible: false,
    clipping: new Plane(new Vector3(0, 0, 1), -2) })), { id: 10, detailed: true, hemisphere: "left" });
});
