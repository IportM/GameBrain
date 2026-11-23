import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Group, Object3D, OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import { ALLEN_SCENE_SCALE, ATLAS_SIZE_MM, ATLAS_VOLUME_CENTER_MM, MESH_CENTER_MM } from "../src/atlas.ts";

// Mathematical scene audit, not a browser/GPU screenshot test.
const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
assert.match(source("AtlasScene.tsx"), /scale=\{source === "allen" \? ALLEN_SCENE_SCALE : SUBJECT_SCENE_SCALE\}/);
assert.match(source("ExperimentMarkers.tsx"), /point\[2\] \/ 1000 - MESH_CENTER_MM\[2\]/);
assert.match(source("ConnectivityVolume.tsx"), /vec3 uv = localPosition \/ boxSize \+ 0\.5/);
assert.match(source("connectivityVolumeCache.ts"), /new Data3DTexture\(new Uint8Array\(buffer\), \.\.\.shape\)/);

const parent = new Group();
parent.scale.set(...ALLEN_SCENE_SCALE);
parent.updateMatrixWorld(true);
assert.equal(parent.matrixWorld.determinant(), 1, "Anatomy must not be mirrored");
const marker = new Object3D();
const point = [3.01, 4.37, 7.97];
marker.position.fromArray(point.map((value, axis) => value - MESH_CENTER_MM[axis]));
parent.add(marker);
parent.updateMatrixWorld(true);
const markerWorld = marker.getWorldPosition(new Vector3());
const volume = new Object3D();
volume.position.fromArray(ATLAS_VOLUME_CENTER_MM);
parent.add(volume);
parent.updateMatrixWorld(true);
const fromTexture = new Vector3(...point.map((value, axis) => value - ATLAS_SIZE_MM[axis] / 2));
volume.localToWorld(fromTexture);
assert.ok(fromTexture.distanceTo(markerWorld) < 1e-10, "Point and texture use different coordinate frames");

function world(pointUm) {
  return new Vector3(...pointUm.map((value, axis) => value / 1000 - MESH_CENTER_MM[axis]))
    .applyMatrix4(parent.matrixWorld);
}

// Allen's public svg_thumbnail_widget: vertical rotation +90 degrees,
// then screen=(rotated AP, rotated DV): screen right=AP+, screen up=ML+.
// With the corrected proper rotation, a dorsal camera gives that same projection.
const camera = new OrthographicCamera(-10, 10, 10, -10, .1, 100);
camera.position.set(0, 30, 0);
camera.up.set(0, 0, -1);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld(true);
const origin = world([6700, 4100, 5600]);
const projectedOrigin = origin.clone().project(camera);
for (const coordinates of [[3010, 4370, 7970], [3680, 5000, 2730], [10000, 6000, 9000]]) {
  const projected = world(coordinates).project(camera).sub(projectedOrigin);
  assert.ok(Math.abs(projected.x * 10 - (coordinates[0] - 6700) / 1000) < 1e-10);
  assert.ok(Math.abs(projected.y * 10 - (coordinates[2] - 5600) / 1000) < 1e-10);
}

const initial = new PerspectiveCamera(38, 1, .1, 100);
initial.position.set(15, 13, 16);
initial.lookAt(0, 0, 0);
initial.updateMatrixWorld(true);
const a = world([6700, 4100, 5600]).project(initial);
const b = world([6700, 4100, 7970]).project(initial);
assert.ok(b.y > a.y, "Expected high ML above midline with the corrected initial camera");
console.log("PASS: official marker and volume UV map to identical world coordinates.");
console.log("PASS: Allen axial projection (AP right, high ML up) is reproduced by camera rotation without reflecting the data.");
console.log("PASS: the corrected initial camera projects high ML up, consistent with that Allen axial view.");
console.log("Scope: coordinate mathematics and source checks only; no browser/GPU render assertion.");
