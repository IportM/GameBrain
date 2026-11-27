import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { BufferGeometry, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial } from "three";
import { WebGLRenderList } from "three/src/renderers/webgl/WebGLRenderLists.js";

test("native regions respect slice depth without writing an opaque barrier over fibres", () => {
  const source = readFileSync(new URL("../src/NativeSelectedRegion.tsx", import.meta.url), "utf8");
  assert.match(source, /opacity: \.5, depthTest: true, depthWrite: false/);
  assert.match(source, /material\.depthTest = true/);
  assert.match(source, /material\.opacity = highlighted \? \.85 : \.5/);
  assert.doesNotMatch(source, /material\.depthTest = !highlighted/);
  const slice = readFileSync(new URL("../src/NativeViewer.tsx", import.meta.url), "utf8");
  assert.match(slice, /meshBasicMaterial map=\{texture\} alphaTest=\{0\.01\}/);
  const fibres = readFileSync(new URL("../src/NativeTractograms.tsx", import.meta.url), "utf8");
  assert.match(fibres, /depthTest depthWrite=\{false\}/);
  assert.match(fibres, /raycast=\{\(\) => undefined\}/);
});

test("fixed context/fibre layers remain in the same draw order as camera depths change", () => {
  const geometry = new BufferGeometry();
  const context = new Mesh(geometry, new MeshStandardMaterial({ transparent: true, opacity: .35, depthWrite: false }));
  const fibres = [10, 11].map((order) => {
    const line = new LineSegments(geometry, new LineBasicMaterial({ transparent: true, opacity: .95, depthWrite: false }));
    line.renderOrder = order;
    return line;
  });
  const cap = new Mesh(geometry, new MeshBasicMaterial());
  for (const depths of [[-10, 0, 10], [10, 0, -10], [0, 10, -10], [0, -10, 10]]) {
    const list = new WebGLRenderList();
    list.init();
    [context, ...fibres].forEach((object, i) => list.push(object, geometry, object.material, 0, depths[i], null));
    list.push(cap, geometry, cap.material, 0, 20, null);
    list.sort();
    assert.deepEqual(list.transparent.map((entry) => entry.object), [context, ...fibres]);
    assert.equal(list.opaque[0].object, cap);
    assert.equal(fibres[0].material.depthTest, true);
  }
  geometry.dispose(); context.material.dispose(); cap.material.dispose();
  for (const line of fibres) line.material.dispose();
});
