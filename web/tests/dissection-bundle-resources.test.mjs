import assert from "node:assert/strict";
import { test } from "node:test";
import { BufferGeometry, BufferAttribute, Color, Group, Mesh } from "three";
import { compiledModule } from "./render-module.mjs";
const { compactBundleColors, withBundleLoadSlot, bundleGeometryBytes } = await import(compiledModule(new URL("../src/dissectionBundleResources.ts",import.meta.url)));
function geometry(rgba) {
  return new BufferGeometry().setAttribute("position",new BufferAttribute(new Float32Array(rgba.length/4*3),3))
    .setAttribute("color",new BufferAttribute(new Uint8Array(rgba),4,true));
}
test("uniform colors become one exact material RGBA without modifying geometry",async()=>{
  const mesh=geometry([128,42,210,99,128,42,210,99,128,42,210,99]);
  const positions=mesh.getAttribute("position");
  const result=await compactBundleColors(mesh,new AbortController().signal);
  assert.equal(mesh.getAttribute("color"),undefined);
  assert.equal(mesh.getAttribute("position"),positions);
  assert.equal(result.vertexColors,false);assert.equal(result.alpha,99/255);assert.equal(result.sourceAlpha,true);
  const expected=new Color().setRGB(128/255,42/255,210/255).convertSRGBToLinear();
  assert.deepEqual(result.color.toArray(),expected.toArray());
});
test("nonuniform colors and alpha remain per-vertex, including a different final vertex",async()=>{
  const mesh=geometry([128,42,210,255,128,42,210,255,128,43,210,99]);
  const result=await compactBundleColors(mesh,new AbortController().signal);
  const colors=mesh.getAttribute("color");
  assert.equal(result.vertexColors,true);assert.equal(result.alpha,1);assert.equal(result.sourceAlpha,true);
  assert.equal(colors.array.byteLength,3*16);
  assert.notEqual(colors.getY(0),colors.getY(2));
  assert.ok(Math.abs(colors.getW(2)-99/255)<1e-7);
  const expected=new Color().setRGB(128/255,43/255,210/255).convertSRGBToLinear();
  assert.ok(Math.abs(colors.getY(2)-expected.g)<1e-7);
});
test("uniform-color compaction avoids a 16 MB display array for one million vertices",async()=>{
  const count=1_000_000, colors=new Uint8Array(count*4);colors.fill(255);
  const mesh=new BufferGeometry().setAttribute("position",new BufferAttribute(new Float32Array(count*3),3))
    .setAttribute("color",new BufferAttribute(colors,4,true));
  await compactBundleColors(mesh,new AbortController().signal);
  assert.equal(mesh.getAttribute("color"),undefined);
  assert.equal(count*4*Float32Array.BYTES_PER_ELEMENT,16_000_000);
});
test("resident array accounting counts shared buffers only once and excludes deleted colors",async()=>{
  const mesh=geometry([128,42,210,255,128,42,210,255,128,42,210,255]);
  const scene=new Group();scene.add(new Mesh(mesh),new Mesh(mesh));
  assert.equal(bundleGeometryBytes(scene),36+12);
  await compactBundleColors(mesh,new AbortController().signal);
  assert.equal(bundleGeometryBytes(scene),36);
});
test("bundle loading is serialized; cancelled queued loads never start and failures release the slot",async()=>{
  const events=[];let release;
  const first=withBundleLoadSlot(new AbortController().signal,async()=>{events.push("first");await new Promise(r=>release=r);events.push("done")});
  await Promise.resolve();
  const controller=new AbortController();
  const cancelled=withBundleLoadSlot(controller.signal,async()=>{events.push("cancelled")});
  const rejected=assert.rejects(cancelled,/abort/i);controller.abort();
  const last=withBundleLoadSlot(new AbortController().signal,async()=>{events.push("last");throw new Error("synthetic failure")});
  const failed=assert.rejects(last,/synthetic failure/);
  assert.deepEqual(events,["first"]);release();await first;await rejected;await failed;
  assert.deepEqual(events,["first","done","last"]);
  assert.equal(await withBundleLoadSlot(new AbortController().signal,async()=>"recovered"),"recovered");
});
