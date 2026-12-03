import assert from "node:assert/strict";
import { test } from "node:test";
import { compiledModule } from "./render-module.mjs";
const { createPerformanceRecorder, measureViewerLoad, viewerPerformance } = await import(compiledModule(new URL("../src/viewerPerformance.ts", import.meta.url)));

test("disabled measurement preserves cached Promise identity and errors remain unchanged", async () => {
  const cached = Promise.resolve("cached");
  assert.equal(measureViewerLoad("modality-slice", () => cached), cached);
  viewerPerformance.start("Modality switch", 0, null);
  const error = new Error("synthetic failure");
  await assert.rejects(measureViewerLoad("modality-slice", async () => { throw error; }), (failure) => failure === error);
  const report = viewerPerformance.stop(10, null);
  assert.equal(report.loads[0].success, false);
  assert.equal(report.pending_loads_at_stop, 0);
});

test("recording is opt-in and reports UI intervals, sampled JS heap and WebGL counters separately", () => {
  const recorder = createPerformanceRecorder();
  recorder.frame(100); recorder.resource(500);
  assert.equal(recorder.getSnapshot().recording, false);
  recorder.start("Dissection slider", 1000, 100);
  for (const value of [16, 16, 80]) recorder.frame(value);
  recorder.heap(150); recorder.longTask(75); recorder.resource(500);
  recorder.renderer("dissection", { geometries: 3, textures: 3, calls: 1, triangles: 500, lines: 0, points: 0 });
  recorder.renderer("dissection", { geometries: 2, textures: 2, calls: 2, triangles: 600, lines: 0, points: 0 });
  const report = recorder.stop(2000, 90);
  assert.equal(report.duration_ms, 1000);
  assert.equal(report.ui_frame_intervals.p95_ms, 80);
  assert.equal(report.ui_frame_intervals.over_50_ms, 1);
  assert.deepEqual(report.js_heap_bytes, { start: 100, end: 90, sampled_peak: 150 });
  assert.equal(report.webgl_last_pass_peaks.dissection.geometries, 3);
  assert.equal(report.webgl_last_pass_peaks.dissection.frames, 2);
  assert.equal(report.resources.transfer_bytes, 500);
  assert.equal(recorder.getSnapshot().recording, false);
  recorder.resource(1000);
  assert.equal(report.resources.transfer_bytes, 500);
});

test("old pending work cannot pollute a later recording", () => {
  const recorder = createPerformanceRecorder();
  recorder.start("Open viewer", 0, null);
  const old = recorder.beginLoad("dissection-full", 1);
  const report = recorder.stop(10, null);
  assert.equal(report.pending_loads_at_stop, 1);
  recorder.start("Modality switch", 20, null);
  old(21, true);
  const finish = recorder.beginLoad("modality-slice", 25);
  finish(30, true);
  const next = recorder.stop(40, null);
  assert.deepEqual(next.loads, [{ kind: "modality-slice", duration_ms: 5, success: true }]);
  assert.equal(next.pending_loads_at_stop, 0);
  assert.equal(next.js_heap_bytes.sampled_peak, null);
});

test("samples are bounded, invalid UI intervals are ignored and recording status only notifies start/stop", () => {
  const recorder = createPerformanceRecorder();
  let notifications = 0;
  const unsubscribe = recorder.subscribe(() => notifications++);
  recorder.start("Tractogram navigation", 0, null);
  for (const value of [NaN, Infinity, -5, 0]) recorder.frame(value);
  for (let i = 0; i < 30001; i++) recorder.frame(16);
  const report = recorder.stop(500000, null);
  assert.equal(report.ui_frame_intervals.samples, 30000);
  assert.equal(report.ui_frame_intervals.dropped_samples, 1);
  assert.equal(notifications, 2);
  assert.doesNotMatch(JSON.stringify(report), /source_file|\.nii|\/Users\/|C:\\\\Users/);
  unsubscribe();
});
