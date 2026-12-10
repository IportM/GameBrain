import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { compiledModule } from "./render-module.mjs";
const { createDiskGuard } = await import(compiledModule(new URL("../server/resourceLimits.ts", import.meta.url)));

test("concurrent upload reservations cannot spend the disk reserve twice", () => {
  let free = 1000;
  const disk = createDiskGuard("unused", 200, () => free);
  const first = disk.reserve(600);
  assert.throws(() => disk.reserve(201), /disk space/);
  const second = disk.reserve(200);
  first.consume(100); free -= 100;
  disk.check();
  first.release(); first.release(); second.release();
  assert.doesNotThrow(() => disk.reserve(700).release());
  for (const bad of [NaN, -1, Infinity, 1.5]) assert.throws(() => disk.check(bad), /Invalid/);
});

test("unknown-size uploads are checked during transfer and release reservations on abort", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let free = 1000;
  const disk = createDiskGuard("unused", 200, () => free);
  const request = Object.assign(new PassThrough(), { headers: {} }), destination = new PassThrough();
  const failed = new Promise((done) => destination.once("error", done));
  disk.watchUpload(request, destination); request.pipe(destination); destination.resume();
  request.write("hello"); free = 199; t.mock.timers.tick(1001);
  assert.match((await failed).message, /disk space/);
  request.destroy();
  free = 1000; assert.doesNotThrow(() => disk.reserve(800).release());
});

test("successful uploads and stream closure release the declared reservation", async () => {
  const disk = createDiskGuard("unused", 200, () => 1000);
  const request = Object.assign(new PassThrough(), { headers: { "content-length": "600" } });
  const destination = new PassThrough(); destination.resume();
  disk.watchUpload(request, destination);
  const done = new Promise((resolve) => destination.once("finish", resolve));
  request.pipe(destination); request.end(Buffer.alloc(600)); await done;
  assert.doesNotThrow(() => disk.reserve(800).release());
});

test("failed or unreadable filesystem statistics fail closed", () => {
  assert.throws(() => createDiskGuard("unused", 200, () => NaN).check(), /Could not check/);
  assert.throws(() => createDiskGuard("unused", 200, () => { throw new Error("statfs failed"); }).check(), /statfs/);
});
