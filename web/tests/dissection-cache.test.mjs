import assert from "node:assert/strict";
import { test } from "node:test";
import { compiledModule } from "./render-module.mjs";
const { createDissectionCache } = await import(compiledModule(new URL("../src/dissectionCache.ts", import.meta.url)));
const { dissectionFrame, estimatedDissectionBytes } = await import(compiledModule(new URL("../src/dissectionData.ts", import.meta.url)));
const stage = (id) => ({ stage: id, bytes: 4, vertices: 3, triangles: 1, texture_size: [8, 8], bounds: [[0, 0, 0], [1, 2, 3]] });

test("all three stages remain warm across repeated slider sweeps", async () => {
  const calls = [], disposed = [];
  const cache = createDissectionCache(async (entry) => { calls.push(entry.stage); return entry.stage; }, (value) => disposed.push(value));
  for (const id of ["01", "02", "01", "03", "02", "01", "03"]) {
    const lease = cache.retain(stage(id));
    assert.equal(await lease.promise, id);
    assert.equal(cache.peek(stage(id)), id); lease.release();
  }
  assert.deepEqual(calls, ["01", "02", "03"]);
  assert.deepEqual(disposed, []);
  cache.clear();
  assert.deepEqual(disposed.sort(), ["01", "02", "03"]);
});

test("an obsolete decode finishes before a new decode starts and its result is disposed", async () => {
  const calls = [], disposed = [];
  let finish;
  const cache = createDissectionCache((entry) => {
    calls.push(entry.stage);
    return entry.stage === "01" ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(entry.stage);
  }, value => disposed.push(value));
  const first = cache.retain(stage("01"));
  const rejected = assert.rejects(first.promise, { name: "AbortError" });
  await Promise.resolve();
  first.release();
  const second = cache.retain(stage("02"));
  assert.deepEqual(calls, ["01"]);
  finish("01");
  await rejected;
  assert.equal(await second.promise, "02");
  assert.deepEqual(calls, ["01", "02"]);
  assert.deepEqual(disposed, ["01"]);
  second.release(); cache.clear();
});

test("cache cleanup can be followed by React StrictMode setup without retaining cancelled tasks", async () => {
  let calls = 0;
  const cache = createDissectionCache(async entry => { calls++; return entry.stage; }, () => {});
  const old = cache.retain(stage("01"));
  const rejected = assert.rejects(old.promise, { name: "AbortError" });
  cache.clear(); old.release();
  const fresh = cache.retain(stage("01"));
  await rejected;
  assert.equal(await fresh.promise, "01");
  assert.equal(calls, 1);
  fresh.release(); cache.clear();
});

test("the byte budget evicts unused surfaces and prevents oversized neighbour prefetch", async () => {
  const disposed = [], first = stage("01"), second = stage("02");
  const budget = estimatedDissectionBytes(first) + 1;
  const cache = createDissectionCache(async entry => entry.stage, value => disposed.push(value), budget);
  assert.equal(cache.canPrefetch(first, second), false);
  assert.equal(cache.canPrefetchSeries([first, second]), false);
  const a = cache.retain(first); await a.promise; a.release();
  const b = cache.retain(second); await b.promise;
  assert.deepEqual(disposed, ["01"]);
  b.release(); cache.clear();
});

test("full-resolution three-stage prefetch fits the default budget but remains bounded", () => {
  const cache = createDissectionCache(async entry => entry.stage, () => {});
  const stages = [2127037, 2547603, 2584828].map((vertices, index) => ({
    ...stage(String(index + 1)), vertices, triangles: [3851618, 4627708, 4640731][index], texture_size: [8192, 8192],
  }));
  assert.equal(cache.canPrefetchSeries(stages), true);
  assert.equal(cache.canPrefetchSeries([...stages, stage("04")]), false);
  assert.equal(cache.canPrefetchSeries(stages.map(entry => ({ ...entry, texture_size: [16384, 16384] }))), false);
});

test("all stages share one frame without changing any original coordinates", () => {
  const stages = [{ bounds: [[-10, -10, -10], [0, 0, 0]] }, { bounds: [[-5, -10, -10], [2, 0, 0]] }];
  const before = JSON.stringify(stages);
  assert.deepEqual(dissectionFrame(stages), { center: [-4, -5, -5], extent: 12 });
  assert.equal(JSON.stringify(stages), before);
  assert.throws(() => dissectionFrame([]), /No dissection/);
  assert.throws(() => dissectionFrame([{ bounds: [[NaN, 0, 0], [1, 1, 1]] }]), /Invalid/);
});

test("sixteen lightweight previews survive full-quality LRU eviction", async () => {
  const fullDisposed = [], previewDisposed = [];
  const full = createDissectionCache(async entry => `full-${entry.stage}`, value => fullDisposed.push(value));
  const preview = createDissectionCache(async entry => `preview-${entry.stage}`, value => previewDisposed.push(value), 512 * 1024 ** 2, 16);
  for (let i = 1; i <= 16; i++) {
    const entry = stage(String(i));
    const light = preview.retain(entry); await light.promise; light.release();
    const heavy = full.retain(entry); await heavy.promise; heavy.release();
  }
  assert.equal(fullDisposed.length, 13);
  assert.equal(full.peek(stage("1")), undefined);
  assert.equal(preview.peek(stage("1")), "preview-1");
  assert.deepEqual(previewDisposed, []);
  full.clear(); preview.clear();
  assert.equal(fullDisposed.length, 16);
  assert.equal(previewDisposed.length, 16);
});
