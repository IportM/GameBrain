import assert from "node:assert/strict";
import { test } from "node:test";
import { nativeRegionMatrix, nativeVoxelOffset } from "../src/nativeRegionGeometry.ts";

function point(matrix, value) {
  return [0, 1, 2].map((row) => value.reduce((sum, v, column) => sum + matrix[row * 4 + column] * v, matrix[row * 4 + 3]));
}

test("native annotation meshes match centered RAS millimetres, including oblique acquisition", () => {
  const angle = 8 * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  const direction = [[-c, s, 0], [-s, -c, 0], [0, 0, 1]];
  const delta = [1.2, -2.3, .7];
  const mesh = [-delta[1] * 1000, -delta[2] * 1000, delta[0] * 1000];
  const actual = point(nativeRegionMatrix(direction), mesh);
  const expected = [c * delta[0] - s * delta[1], s * delta[0] + c * delta[1], delta[2]];
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-10));
  assert.deepEqual(point(nativeRegionMatrix(direction), [0, 0, 0]), [0, 0, 0]);
});

test("mesh conversion preserves axis flips instead of forcing a canonical direction", () => {
  const matrix = nativeRegionMatrix([[1, 0, 0], [0, -1, 0], [0, 0, -1]]);
  assert.deepEqual(point(matrix, [-2000, -3000, 1000]), [-1, 2, -3]);
});

test("invalid atlas orientation is rejected", () => {
  assert.throws(() => nativeRegionMatrix([[1, 0, 0]]), /orientation/);
  assert.throws(() => nativeRegionMatrix([[NaN, 0, 0], [0, 1, 0], [0, 0, 1]]), /orientation/);
});

test("native picking uses voxel centres and rejects points outside the displayed image", () => {
  assert.equal(nativeVoxelOffset([3, 4, 5], [1, 2, 3]), 33);
  assert.equal(nativeVoxelOffset([3, 4, 5], [.6, 2.1, 2.8]), 33);
  assert.equal(nativeVoxelOffset([3, 4, 5], [3, 0, 0]), null);
  assert.equal(nativeVoxelOffset([3, 4, 5], [-1, 0, 0]), null);
  assert.equal(nativeVoxelOffset([3, 4, 5], [NaN, 0, 0]), null);
});
