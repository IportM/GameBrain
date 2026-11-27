import assert from "node:assert/strict";
import { test } from "node:test";
import { compiledModule } from "./render-module.mjs";
import { nativeSliceCounts, resolveNativeSlicePositions } from "../src/nativeSlicePositions.ts";
const { sliceCanvas } = await import(compiledModule(new URL("../src/nativeSliceRendering.ts", import.meta.url)));

test("FA starts at its own midpoint in all planes, independently of larger Allen indices", () => {
  const shape = [192, 384, 192];
  assert.deepEqual(nativeSliceCounts(shape), { coronal: 384, sagittal: 192, axial: 192 });
  assert.deepEqual(resolveNativeSlicePositions(null, shape, "FA:1"), { coronal: 192, sagittal: 96, axial: 96 });
  const allen = { imageKey: "Allen", indexes: { coronal: 264, sagittal: 228, axial: 160 } };
  assert.deepEqual(resolveNativeSlicePositions(allen, shape, "FA:1"), { coronal: 192, sagittal: 96, axial: 96 });
});

test("FA keeps independent plane positions on return, but a new image starts centered", () => {
  const state = { imageKey: "FA:1", indexes: { coronal: 25, sagittal: 0, axial: 191 } };
  assert.deepEqual(resolveNativeSlicePositions(state, [192, 384, 192], "FA:1"), state.indexes);
  assert.deepEqual(resolveNativeSlicePositions(state, [80, 120, 64], "FA:2"), { coronal: 60, sagittal: 40, axial: 32 });
});

test("invalid native indices return to the middle without altering valid planes or the source state", () => {
  const state = { imageKey: "FA:1", indexes: { coronal: 3, sagittal: 228, axial: NaN } };
  assert.deepEqual(resolveNativeSlicePositions(state, [192, 384, 192], "FA:1"), { coronal: 3, sagittal: 96, axial: 96 });
  assert.equal(state.indexes.sagittal, 228);
  for (const value of [-1, Infinity, 1.5]) {
    assert.equal(resolveNativeSlicePositions({ imageKey: "FA:1", indexes: { ...state.indexes, sagittal: value } }, [192, 384, 192], "FA:1").sagittal, 96);
  }
});

function canvas() {
  const draws = [];
  const context = { createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(value) { this.pixels = value.data; },
    fillRect(x, y) { draws.push({ x, y, color: this.fillStyle }); } };
  return { getContext: () => context, context, draws };
}
test("native outlines use each region's official Allen colour, not a uniform contour colour", () => {
  const grid = { shape: [2, 2, 2] };
  const labels = new Uint32Array(8); labels[0] = 10; labels[4] = 20;
  const output = canvas();
  sliceCanvas(new Float32Array(8).fill(.5), grid, "coronal", 0, 0, 1,
    { regions: { labels, colors: new Map([[10, "#123456"], [20, "#abcdef"]]) } }, output);
  const values = output.context.pixels;
  assert.deepEqual([...values.slice(8, 11)], [40, 67, 94]);
  assert.deepEqual([...values.slice(12, 15)], [162, 190, 217]);
});
test("selected regions and hover preview keep their own colours on the same native slice", () => {
  const labels = new Uint32Array([10, 20]);
  const output = canvas();
  sliceCanvas(new Float32Array([.5, .5]), { shape: [2, 1, 1] }, "coronal", 0, 0, 1,
    { selection: { labels, colors: new Map([[10, [255, 0, 0]], [20, [0, 255, 0]]]) } }, output);
  const pixels = output.context.pixels;
  assert.ok(pixels[0] > pixels[1]);
  assert.ok(pixels[5] > pixels[4]);
});
test("Allen overlay blend runs from reference-only to atlas-only without changing mask transparency", () => {
  const reference = new Float32Array([.5]);
  for (const [blend, expected] of [[0, 128], [50, 166], [100, 204]]) {
    const output = canvas();
    sliceCanvas(reference, { shape: [1, 1, 1] }, "axial", 0, 0, 1,
      { mask: new Uint8Array([0]), overlay: { values: new Float32Array([.8]), support: new Uint32Array([10]), blend } }, output);
    assert.equal(output.context.pixels[0], expected);
    assert.equal(output.context.pixels[3], 0);
  }
});

test("unilateral native selection follows warped hemispheres, not the centre of the FA", () => {
  const output = canvas();
  sliceCanvas(new Float32Array([.5, .5, .5]), { shape: [3, 1, 1] }, "coronal", 0, 0, 1,
    { selection: { labels: new Uint32Array([10, 10, 10]), hemispheres: new Uint8Array([1, 1, 2]),
      colors: new Map([["10:left", [255, 0, 0]]]) } }, output);
  assert.ok(output.context.pixels[0] > 128);
  assert.ok(output.context.pixels[4] > 128);
  assert.equal(output.context.pixels[8], 128);
});

test("hover and selection outline the region without colouring its interior", () => {
  const output = canvas();
  const shape = [7, 1, 7];
  sliceCanvas(new Float32Array(49).fill(.5), { shape }, "coronal", 0, 0, 1,
    { selection: { labels: new Uint32Array(49).fill(10), colors: new Map([[10, [255, 0, 0]]]) } }, output);
  const pixels = output.context.pixels;
  assert.deepEqual([...pixels.slice((3 * 7 + 3) * 4, (3 * 7 + 3) * 4 + 4)], [128, 128, 128, 255]);
  assert.ok(pixels[0] > pixels[1]);
});

test("a parent selection has one external outline, not highlight edges between all its descendants", () => {
  const output = canvas();
  const labels = new Uint32Array(49);
  for (let x = 0; x < 7; x++) labels.fill(x < 3 ? 10 : 20, x * 7, (x + 1) * 7);
  sliceCanvas(new Float32Array(49).fill(.5), { shape: [7, 1, 7] }, "coronal", 0, 0, 1,
    { selection: { labels, colors: new Map([[10, [255, 0, 0]], [20, [255, 0, 0]]]), groups: new Map([[10, 1], [20, 1]]) } }, output);
  assert.deepEqual([...output.context.pixels.slice((3 * 7 + 3) * 4, (3 * 7 + 3) * 4 + 3)], [128, 128, 128]);
});
