import assert from "node:assert/strict";
import { test } from "node:test";
import { FrontSide, BackSide, Group, Matrix4, Mesh, MeshBasicMaterial, Plane, Quaternion, Vector2, Vector3 } from "three";
import { compiledModule } from "./render-module.mjs";
const { sliceClippingPlane, slicePlaneTransform, sliceSectionSide, regionClippingPlanes } = await import(compiledModule(new URL("../src/sceneGeometry.ts", import.meta.url)));
const { CUT_SURFACE_STENCIL, connectivityCutMask } = await import(compiledModule(new URL("../src/cutSurfaceMask.ts", import.meta.url)));
const { visibleSceneHit, slicePixel, sliceRegionAt, atlasSurfaceLocation } = await import(compiledModule(new URL("../src/scenePicking.ts", import.meta.url)));
const { MESH_CENTER_MM, ALLEN_SCENE_SCALE, retainedSideLabel } = await import(compiledModule(new URL("../src/atlas.ts", import.meta.url)));

test("highlighted regions remain whole in clipped brain mode while context and hemisphere constraints remain valid", () => {
  const slice = new Plane(new Vector3(0, 1, 0), 0);
  const hemisphere = new Plane(new Vector3(1, 0, 0), 0);
  assert.deepEqual(regionClippingPlanes(slice, true), []);
  assert.deepEqual(regionClippingPlanes(slice, false), [slice]);
  assert.deepEqual(regionClippingPlanes(slice, true, [hemisphere]), [hemisphere]);
});

test("Allen sagittal kept-side labels retain the matching documented injection center", () => {
  const landmarks = [
    { id: 180709230, side: "Right", um: [3010, 4370, 7970] },
    { id: 475616836, side: "Left", um: [3680, 5000, 2730] },
  ];
  const midline = slicePlaneTransform("sagittal", 228, 25).position[2];
  for (const direction of ["negative", "positive"]) {
    const label = retainedSideLabel("sagittal", direction, "allen");
    const clip = sliceClippingPlane("sagittal", midline, direction, "allen");
    for (const { id, side, um } of landmarks) {
      const world = new Vector3(...um.map((v, axis) => (v / 1000 - MESH_CENTER_MM[axis]) * ALLEN_SCENE_SCALE[axis]));
      assert.equal(clip.distanceToPoint(world) >= 0, side === label, `${label}, experiment ${id}`);
    }
  }
});

test("imported sagittal labels and all non-sagittal kept-side labels stay unchanged", () => {
  const labels = (plane, source) => ["negative", "positive"].map(dir => retainedSideLabel(plane, dir, source));
  assert.deepEqual(labels("sagittal", "subject"), ["Right", "Left"]);
  for (const source of ["allen", "subject"]) {
    assert.deepEqual(labels("coronal", source), ["Anterior", "Posterior"]);
    assert.deepEqual(labels("axial", source), ["Superior", "Inferior"]);
  }
});

test("Allen scene is a proper rotation and preserves anatomical handedness", () => {
  const matrix = new Matrix4().makeScale(...ALLEN_SCENE_SCALE);
  assert.equal(matrix.determinant(), 1);
  const posterior = new Vector3(1, 0, 0).transformDirection(matrix);
  const ventral = new Vector3(0, 1, 0).transformDirection(matrix);
  const right = new Vector3(0, 0, 1).transformDirection(matrix);
  assert.ok(posterior.cross(ventral).distanceTo(right) < 1e-10);
});

function pickHit(distance, data, point = new Vector3()) {
  const object = new Mesh(undefined, new MeshBasicMaterial());
  Object.assign(object.userData, data);
  return { distance, object, point, uv: new Vector2(0.5, 0.5) };
}

test("tooltip picking reads the cut face unless a visible surface is in front", () => {
  const cut = pickHit(2, { sliceSection: true });
  const behind = pickHit(5, { regionId: 315 });
  const front = pickHit(1, { regionId: 512 });
  assert.equal(visibleSceneHit([behind, cut], () => true), cut);
  assert.equal(visibleSceneHit([behind, cut, front], () => true), front);
  assert.equal(visibleSceneHit([behind, cut], () => false), behind);
  assert.equal(visibleSceneHit([pickHit(0.5, {}), cut], () => true), cut); // Ignore volume proxy boxes.
});

test("clipped, invisible and depth-only surfaces cannot steal a cut tooltip", () => {
  const cut = pickHit(2, { sliceSection: true });
  const clipped = pickHit(1, { regionId: 315 }, new Vector3(0, 0, -1));
  clipped.object.material.clippingPlanes = [new Plane(new Vector3(0, 0, 1), 0)];
  const hidden = pickHit(0.5, { regionId: 512 });
  const parent = new Group(); parent.visible = false; parent.add(hidden.object);
  const depth = pickHit(0.25, { wholeBrain: true }); depth.object.material.colorWrite = false;
  assert.equal(visibleSceneHit([clipped, hidden, depth, cut], () => true), cut);
});

test("selected overlays are picked in the same foreground layer used by rendering", () => {
  const cut = pickHit(2, { sliceSection: true });
  const overlay = pickHit(4, { tooltipRegionId: 315 }); overlay.object.layers.set(1);
  assert.equal(visibleSceneHit([cut, overlay], () => true), overlay);
});

test("plane UVs and world surface points map into the annotation image coordinates", () => {
  assert.deepEqual(slicePixel(new Vector2(0.25, 0.75), 100, 80), { x: 25, y: 20 });
  assert.deepEqual(slicePixel(new Vector2(1, 0), 100, 80), { x: 99, y: 79 });
  const location = atlasSurfaceLocation(new Vector3(10 - MESH_CENTER_MM[0], -(2 - MESH_CENTER_MM[1]), -(6 - MESH_CENTER_MM[2])));
  assert.equal(location.index, 400);
  assert.ok(Math.abs(location.horizontal - 6 / 11.4) < 1e-10);
  assert.ok(Math.abs(location.vertical - 0.25) < 1e-10);
  assert.equal(atlasSurfaceLocation(new Vector3(-100, 0, 0)), null);
});

test("hover and click decode the exact same detailed region at the visible cut UV", () => {
  const mask = { width: 2, height: 2, pixels: new Uint8ClampedArray(16) };
  mask.pixels[0] = 232; mask.pixels[1] = 3; // RGB24 label 1000, not a coarse family ID.
  mask.pixels[12] = 2;
  const regions = new Map([[1000, 333], [2, 315]]);
  assert.equal(sliceRegionAt(new Vector2(0.1, 0.9), mask, regions), 333);
  assert.equal(sliceRegionAt(new Vector2(0.9, 0.1), mask, regions), 315);
  assert.equal(sliceRegionAt(new Vector2(0.9, 0.9), mask, regions), null);
  assert.equal(sliceRegionAt(new Vector2(0.1, 0.9), mask, undefined), null);
});

function outwardNormal(quaternion, side, imported = false) {
  const normal = new Vector3(0, 0, 1).applyQuaternion(quaternion);
  normal.y *= -1;
  if (!imported) normal.z *= -1;
  return side === BackSide ? normal.negate() : normal;
}

test("all Allen cut faces point to the removed half for both clipping directions", () => {
  for (const plane of ["coronal", "sagittal", "axial"]) {
    for (const resolution of [10, 25, 50]) {
      const transform = slicePlaneTransform(plane, 10, resolution);
      const clipNormal = plane === "coronal" ? new Vector3(1, 0, 0) : plane === "sagittal" ? new Vector3(0, 0, -1) : new Vector3(0, -1, 0);
      for (const direction of [1, -1]) {
        const keptSide = clipNormal.clone().multiplyScalar(direction);
        const side = sliceSectionSide(transform.quaternion, keptSide);
        assert.ok(side === FrontSide || side === BackSide);
        assert.ok(outwardNormal(transform.quaternion, side).dot(keptSide) < -.999);
      }
    }
  }
});

test("the imported sagittal convention faces the open half without mirroring its image", () => {
  const quaternion = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(
    new Vector3(-1, 0, 0), new Vector3(0, -1, 0), new Vector3(0, 0, 1),
  ));
  const saved = quaternion.clone();
  for (const sign of [1, -1]) {
    const normal = new Vector3(0, 0, sign);
    assert.ok(outwardNormal(quaternion, sliceSectionSide(quaternion, normal, true), true).dot(normal) < -.999);
  }
  assert.ok(quaternion.equals(saved));
});

test("3D connectivity is masked only where the visible cut face wrote stencil", () => {
  const mask = connectivityCutMask(true);
  assert.equal(mask.stencilWrite, true);
  assert.equal(mask.stencilRef, CUT_SURFACE_STENCIL.stencilRef);
  assert.notEqual(mask.stencilFunc, CUT_SURFACE_STENCIL.stencilFunc);
  assert.equal(mask.stencilWriteMask, 0);
  assert.equal(connectivityCutMask(false).stencilWrite, false);
});
