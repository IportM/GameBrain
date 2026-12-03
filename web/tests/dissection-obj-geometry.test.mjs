import assert from "node:assert/strict";
import { test } from "node:test";
import { MeshBasicMaterial } from "three";
import { compiledModule } from "./render-module.mjs";
const { restoreObjMeshes, estimatedObjBytes, objCachePolicy } = await import(compiledModule(new URL("../src/dissectionObjGeometry.ts", import.meta.url)));
const { createDissectionCache } = await import(compiledModule(new URL("../src/dissectionCache.ts", import.meta.url)));

test("worker geometry keeps original coordinates and UVs without copying transferred arrays", () => {
  const data = { position: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), uv: new Float32Array([0, 0, 1, 0, 0, 1]) };
  const material = new MeshBasicMaterial();
  const scene = restoreObjMeshes([data], material), mesh = scene.children[0];
  assert.equal(mesh.geometry.getAttribute("position").array, data.position);
  assert.equal(mesh.geometry.getAttribute("uv").array, data.uv);
  assert.equal(mesh.material, material);
  assert.equal(mesh.geometry.getAttribute("position").count, 3);
  mesh.geometry.dispose(); material.dispose();
});

test("OBJ cache accounts for expanded triangles and conservatively disables prefetch on small devices", async () => {
  const stage = { stage: "01", triangles: 4_759_484, vertices: 2_606_365, texture_size: [8192, 8192] };
  assert.ok(estimatedObjBytes(stage) > 800_000_000);
  assert.equal(objCachePolicy(4).prefetch, false);
  assert.equal(objCachePolicy(8).entries, 2);
  const next = { ...stage, stage: "02" };
  let loads = 0;
  const policy = objCachePolicy(8);
  const cache = createDissectionCache(async (asset) => { loads++; return asset.stage; }, () => {}, policy.budget, policy.entries, estimatedObjBytes);
  assert.equal(cache.canPrefetch(stage, next), true);
  for (const asset of [stage, next, stage, next]) {
    const lease = cache.retain(asset); await lease.promise; lease.release();
  }
  assert.equal(loads, 2);
  assert.equal(cache.has(stage), true);
  const small = createDissectionCache(async () => "ok", () => {}, 1024 ** 3, 1, estimatedObjBytes);
  assert.equal(small.canPrefetch(stage, next), false);
  cache.clear(); small.clear();
});
