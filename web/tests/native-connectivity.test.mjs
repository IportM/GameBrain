import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Matrix4, Vector3 } from "three";
import { compiledModule } from "./render-module.mjs";
const { nativeConnectivityMatchesGrid, nativeConnectivityMatrix } = await import(compiledModule(new URL("../src/nativeConnectivity.ts", import.meta.url)));
const { sliceCanvas, sliceVoxel, sliceSize } = await import(compiledModule(new URL("../src/nativeSliceRendering.ts", import.meta.url)));
const { default: Switcher } = await import(compiledModule(new URL("../src/NativeSpaceSwitcher.tsx", import.meta.url)));
const grid = { shape: [3, 4, 2], affine_mm: [[.1, .02, 0, 12], [0, .2, .01, -5], [0, 0, .3, 7], [0, 0, 0, 1]] };

test("native connectivity controls and mapped signals require a completed Allen registration", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /const subjectAnnotationsAvailable\s*=\s*allenRegistrationState.status === "completed" &&\s*Boolean\(allenRegistrationState.hasNativeAssets\)/);
  assert.match(app, /connectivityControls=\{subjectAnnotationsAvailable \? renderSliceToolbar\(true\) : undefined\}/);
  assert.match(app, /connectivity=\{subjectAnnotationsAvailable && connectivityVisible && connectivityState.hasNativeViewerAssets/);
});

test("FA connectivity requires the same canonical grid and rejects legacy or shifted maps", () => {
  const manifest = { voxel_layout: "ras-native-v1", volume_shape: grid.shape, volume_affine_mm: grid.affine_mm };
  assert.equal(nativeConnectivityMatchesGrid(manifest, grid), true);
  for (const patch of [{ voxel_layout: undefined }, { volume_shape: [4, 3, 2] }, { volume_affine_mm: null }, { volume_affine_mm: [null, [], [], []] },
    { volume_affine_mm: grid.affine_mm.map((row, i) => row.map((value, j) => value + (i === 0 && j === 3 ? 1 : 0))) }]) assert.equal(nativeConnectivityMatchesGrid({ ...manifest, ...patch }, grid), false);
});

test("3D texture coordinates preserve affine scale, shear and subject left/right", () => {
  const affine = new Matrix4().set(...grid.affine_mm.flat());
  const middle = new Vector3(...grid.shape.map((n) => (n - 1) / 2));
  const center = middle.clone().applyMatrix4(affine);
  const transform = nativeConnectivityMatrix(grid);
  for (const voxel of [[0, 0, 0], [2, 3, 1], [1, 2, 1]]) {
    const expected = new Vector3(...voxel).applyMatrix4(affine).sub(center);
    const actual = new Vector3(...voxel).sub(middle).applyMatrix4(transform);
    assert.ok(expected.distanceTo(actual) < 1e-10);
  }
});

test("x-fast signals reach the same native voxel in all slices, respecting mask, opacity and threshold", () => {
  const signals = new Uint8Array(24); signals[2 + 3 * (1 + 4)] = 255;
  const original = signals.slice();
  for (const [plane, index] of [["coronal", 1], ["sagittal", 2], ["axial", 1]]) {
    const [width, height] = sliceSize(grid.shape, plane);
    const context = { createImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData(image) { this.pixels = image.data; } };
    const canvas = { getContext: () => context };
    for (const opacity of [0, 1]) {
      sliceCanvas(new Float32Array(24).fill(.5), grid, plane, index, 0, 1, { connectivity: { injection: signals, opacity, threshold: .2 } }, canvas);
      for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
        const [x, y, z] = sliceVoxel(grid.shape, plane, index, column, row);
        const expected = opacity && x === 2 && y === 1 && z === 1 ? [255, 65, 55] : [128, 128, 128];
        const offset = (row * width + column) * 4;
        assert.deepEqual([...context.pixels.slice(offset, offset + 3)], expected);
      }
    }
    sliceCanvas(new Float32Array(24).fill(.5), grid, plane, index, 0, 1, { mask: new Uint8Array(24), connectivity: { injection: signals, opacity: 1, threshold: 0 } }, canvas);
    assert.ok([...context.pixels].filter((_, i) => i % 4 === 3).every((alpha) => alpha === 0));
  }
  assert.deepEqual(signals, original);
});

test("the quick switch lists native spaces directly and locks itself during work", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /\{!dissectionActive && <NativeSpaceSwitcher\b/);
  const library = { activeId: "fa", spaces: [{ id: "rare", name: "Subject RARE" }, { id: "fa", name: "Subject FA" }] };
  const render = (busy) => renderToStaticMarkup(createElement(Switcher, { library, busy, onSelect() {} }));
  assert.match(render(false), /aria-label="Native space"/);
  assert.match(render(false), /value="fa" selected=""/);
  assert.match(render(false), /Subject RARE/);
  assert.match(render(true), /disabled=""/);
  assert.equal(renderToStaticMarkup(createElement(Switcher, { library: { ...library, spaces: library.spaces.slice(0, 1) }, busy: false, onSelect() {} })), "");
});
