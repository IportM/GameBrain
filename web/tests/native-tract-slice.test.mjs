import assert from "node:assert/strict";
import { test } from "node:test";
import { Matrix4, Vector3 } from "three";
import { centeredWorldToVoxels, tractSliceSegments, tractSliceBrightness, tractSliceSpacingMm } from "../src/nativeTractSlice.ts";
import { tractDirectionColors, tractLinearColors } from "../src/tractDirectionColors.ts";

const shape = [10, 12, 14];
const bundle = (points, offsets = [0, points.length / 3]) => ({
  positions: new Float32Array(points), offsets: new Uint32Array(offsets),
});
const near = (actual, expected) => {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) assert.ok(Math.abs(actual[i] - expected[i]) < 1e-4, `${actual[i]} != ${expected[i]}`);
};

test("oblique centered world coordinates map back to the reference voxel grid", () => {
  const affine = [[.05, -.007, 0, -3], [.007, .05, 0, -4], [0, 0, .052, -8], [0, 0, 0, 1]];
  const matrix = new Matrix4().set(...affine.flat());
  const center = new Vector3(...shape.map((s) => (s - 1) / 2)).applyMatrix4(matrix);
  const points = [[2, 3, 4], [8, 9, 10]];
  const world = new Float32Array(points.flatMap((p) => new Vector3(...p).applyMatrix4(matrix).sub(center).toArray()));
  near(centeredWorldToVoxels(world, affine, shape), points.flat());
});

test("long segments are clipped to a one-voxel slab, not projected from their full depth", () => {
  const data = bundle([2, 2, 5, 8, 8, 5]);
  near(tractSliceSegments(data, shape, "coronal", 5), [5, 8.5, 6, 8.5]);
  assert.equal(tractSliceSegments(data, shape, "coronal", 0).length, 0);
  near(tractSliceSegments(bundle([8, 8, 5, 2, 2, 5]), shape, "coronal", 5), [6, 8.5, 5, 8.5]);
});

test("each slice orientation uses the same pixel centres and vertical flip as the anatomy", () => {
  const data = bundle([2, 3, 4, 2, 3, 4]);
  near(tractSliceSegments(data, shape, "coronal", 3), [2.5, 9.5, 2.5, 9.5]);
  near(tractSliceSegments(data, shape, "sagittal", 2), [3.5, 9.5, 3.5, 9.5]);
  near(tractSliceSegments(data, shape, "axial", 4), [2.5, 8.5, 2.5, 8.5]);
});

test("separate trajectories are never joined across empty space", () => {
  const data = bundle([0, 0, 0, 1, 0, 0, 8, 10, 8, 9, 10, 8], [0, 2, 4]);
  assert.equal(tractSliceSegments(data, shape, "coronal", 5).length, 0);
});

test("coplanar segments remain visible but nearby out-of-slice segments do not", () => {
  near(tractSliceSegments(bundle([1, 5, 2, 3, 5, 4]), shape, "coronal", 5), [1.5, 11.5, 3.5, 9.5]);
  assert.equal(tractSliceSegments(bundle([1, 5.6, 2, 3, 5.6, 4]), shape, "coronal", 5).length, 0);
});

test("physical RAS tangents map X/Y/Z to red/green/blue without joining bundles", () => {
  const data = bundle([0, 0, 0, 1, 0, 0, 4, 3, 9, 4, 4, 9, 6, 8, 0, 6, 8, -1], [0, 2, 4, 6]);
  assert.deepEqual([...tractDirectionColors(data.positions, data.offsets)], [255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255]);
});

test("local colours follow curvature and are invariant under streamline reversal", () => {
  const data = bundle([0, 0, 0, 1, 0, 0, 1, 1, 0]);
  const colors = tractDirectionColors(data.positions, data.offsets);
  assert.deepEqual([...colors], [255, 0, 0, 180, 180, 0, 0, 255, 0]);
  const reversed = bundle([1, 1, 0, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual([...tractDirectionColors(reversed.positions, reversed.offsets)], [0, 255, 0, 180, 180, 0, 255, 0, 0]);
  assert.deepEqual([...tractLinearColors(new Uint8Array([0, 255, 180]))], [0, 255, 116]);
});

test("repeated points and a cancelling central tangent yield finite colours", () => {
  const data = bundle([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0]);
  const colors = tractDirectionColors(data.positions, data.offsets);
  assert.deepEqual([...colors.slice(0, 3)], [0, 0, 0]);
  assert.deepEqual([...colors.slice(6, 9)], [255, 0, 0]);
});

test("slice colours use world tangents before oblique and anisotropic voxel conversion", () => {
  const data = bundle([-2, 0, 0, 2, 0, 0]);
  data.colors = tractDirectionColors(data.positions, data.offsets);
  const affine = [[0, -.2, 0, 0], [.1, 0, 0, 0], [0, 0, .3, 0], [0, 0, 0, 1]];
  centeredWorldToVoxels(data.positions, affine, shape);
  const colors = [];
  const segments = tractSliceSegments(data, shape, "coronal", 5, colors);
  assert.equal(segments.length, 4);
  assert.deepEqual(colors, [255, 0, 0]);
  const emptyColors = [];
  assert.equal(tractSliceSegments(data, shape, "axial", 0, emptyColors).length, 0);
  assert.equal(emptyColors.length, 0);
});

test("adjustable slab clips segments symmetrically and includes only the requested neighbourhood", () => {
  const data = bundle([2, 2, 5, 8, 8, 5]);
  near(tractSliceSegments(data, shape, "coronal", 5, undefined, { thicknessVoxels: 3 }), [4, 8.5, 7, 8.5]);
  const nearby = bundle([1, 5.9, 2, 3, 5.9, 4]);
  assert.equal(tractSliceSegments(nearby, shape, "coronal", 5).length, 0);
  assert.equal(tractSliceSegments(nearby, shape, "coronal", 5, undefined, { thicknessVoxels: 3 }).length, 4);
  for (const thicknessVoxels of [0, -1, NaN, Infinity]) {
    assert.throws(() => tractSliceSegments(data, shape, "coronal", 5, undefined, { thicknessVoxels }), /thickness/);
  }
});

test("depth fade averages distance across a clipped segment, including crossings and reversals", () => {
  near([tractSliceBrightness(0, 0, 2), tractSliceBrightness(1, 1, 2), tractSliceBrightness(-2, -2, 2),
    tractSliceBrightness(-2, 2, 2), tractSliceBrightness(2, -2, 2)], [1, .5, 0, .5, .5]);
  const brightness = [];
  const colors = [];
  const data = bundle([2, 2, 5, 8, 8, 5]);
  data.colors = new Uint8Array([255, 0, 0, 255, 0, 0]);
  const segments = tractSliceSegments(data, shape, "coronal", 5, colors, { thicknessVoxels: 3, brightness });
  assert.equal(brightness.length, segments.length / 4);
  assert.deepEqual(brightness, [128]);
  assert.deepEqual(colors, [255, 0, 0]);
  const outside = [];
  tractSliceSegments(data, shape, "axial", 0, undefined, { brightness: outside });
  assert.equal(outside.length, 0);
});

test("physical slab thickness accounts for spacing, rotation and shear rather than voxel column length", () => {
  const affine = [[.1, .05, 0, 7], [0, .2, 0, -3], [0, 0, .3, 2], [0, 0, 0, 1]];
  near([tractSliceSpacingMm(affine, "sagittal"), tractSliceSpacingMm(affine, "coronal"), tractSliceSpacingMm(affine, "axial")],
    [1 / Math.hypot(10, -2.5), .2, .3]);
  const rotated = [[0, -.2, 0, 0], [.1, 0, 0, 0], [0, 0, .3, 0], [0, 0, 0, 1]];
  near([tractSliceSpacingMm(rotated, "sagittal"), tractSliceSpacingMm(rotated, "coronal"), tractSliceSpacingMm(rotated, "axial")], [.1, .2, .3]);
});
