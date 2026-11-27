import assert from "node:assert/strict";
import { test } from "node:test";
import { Matrix4, Vector3 } from "three";
import { nativeClippingPlane, nativeCutFaceIndices } from "../src/nativeClipping.ts";

test("all native clipping planes follow the oblique grid, slice index and retained side", () => {
  const affine = [[.05, -.007, 0, -3], [.007, .05, 0, -4], [0, 0, .052, -8], [0, 0, 0, 1]];
  const matrix = new Matrix4().set(...affine.flat());
  const shape = [24, 32, 28];
  const center = new Vector3(...shape.map((v) => (v - 1) / 2)).applyMatrix4(matrix);
  for (const axis of [0, 1, 2]) {
    const point = new Vector3(12, 16, 14).setComponent(axis, 8);
    const plane = nativeClippingPlane(affine, shape, axis, 8, false);
    const world = point.clone().applyMatrix4(matrix).sub(center);
    assert.ok(Math.abs(plane.distanceToPoint(world)) < 1e-10);
    const positive = point.clone().setComponent(axis, 9).applyMatrix4(matrix).sub(center);
    assert.ok(plane.distanceToPoint(positive) > 0);
    const flipped = nativeClippingPlane(affine, shape, axis, 8, true);
    assert.ok(flipped.distanceToPoint(positive) < 0);
    const moved = nativeClippingPlane(affine, shape, axis, 10, false);
    assert.ok(moved.distanceToPoint(world) < 0);
  }
});

test("cut face winding faces the removed half in every plane and direction, including mirrored grids", () => {
  const shape = [24, 32, 28];
  for (const sign of [-1, 1]) {
    const affine = [[sign * .05, -.007, 0, -3], [0, .05, 0, -4], [0, 0, .052, -8], [0, 0, 0, 1]];
    const matrix = new Matrix4().set(...affine.flat());
    const center = new Vector3(...shape.map(v => (v - 1) / 2)).applyMatrix4(matrix);
    for (const axis of [0, 1, 2]) for (const flipped of [false, true]) {
      const others = [0, 1, 2].filter(a => a !== axis);
      const vertices = [[0, 0], [10, 0], [0, 10], [10, 10]].map(([u, v]) => new Vector3().setComponent(axis, 8)
        .setComponent(others[0], u).setComponent(others[1], v).applyMatrix4(matrix).sub(center));
      const plane = nativeClippingPlane(affine, shape, axis, 8, flipped);
      const indices = nativeCutFaceIndices(vertices.flatMap(v => v.toArray()), plane);
      for (let i = 0; i < indices.length; i += 3) {
        const a = vertices[indices[i]], b = vertices[indices[i + 1]], c = vertices[indices[i + 2]];
        assert.ok(b.clone().sub(a).cross(c.clone().sub(a)).dot(plane.normal) < 0);
      }
    }
  }
});
