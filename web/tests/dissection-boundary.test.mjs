import assert from "node:assert/strict";
import { test } from "node:test";
import { compiledModule } from "./render-module.mjs";
const { readBoundaryReport, readVisualClosure, visibleBoundaryCandidates } = await import(compiledModule(new URL("../src/dissectionBoundary.ts", import.meta.url)));
const stage = { stage: "01", bytes: 100, texture_sha256: "photo" };
const report = () => ({ version: 1, stage: "01", model_bytes: 100, texture_sha256: "photo", filled: false,
  candidates: [{ id: 1, closed_loop: true, segments: 1, positions: [10, 20, 30, 11, 20, 30] }] });

test("inspection preserves source-space contour coordinates and rejects stale reports", () => {
  const data = report();
  assert.equal(readBoundaryReport(data, stage), data);
  assert.equal(readBoundaryReport(data, { ...stage, bytes: 80, boundary_model_bytes: 100 }), data);
  assert.throws(() => readBoundaryReport(data, { ...stage, bytes: 80 }), /match/);
  for (const changes of [{ stage: "02" }, { model_bytes: 200 }, { texture_sha256: "other" }, { filled: true }]) {
    assert.throws(() => readBoundaryReport({ ...data, ...changes }, stage), /does not match/);
  }
});

test("boundary inspection can show every candidate or one explicitly chosen contour", () => {
  const candidates = [report().candidates[0], { ...report().candidates[0], id: 2 }];
  assert.deepEqual(visibleBoundaryCandidates(candidates, -1), candidates);
  assert.deepEqual(visibleBoundaryCandidates(candidates, 0), [candidates[0]]);
  assert.deepEqual(visibleBoundaryCandidates(candidates, 1), [candidates[1]]);
  assert.deepEqual(visibleBoundaryCandidates(candidates, 8), []);
  assert.deepEqual(visibleBoundaryCandidates([], -1), []);
});

test("malformed, non-finite and oversized contours cannot reach the renderer", () => {
  const candidate = report().candidates[0];
  for (const changes of [{ positions: [0, 0, 0] }, { positions: [NaN, 0, 0, 1, 0, 0] }, { closed_loop: "yes" }, { segments: -1 }]) {
    assert.throws(() => readBoundaryReport({ ...report(), candidates: [{ ...candidate, ...changes }] }, stage), /Invalid/);
  }
  assert.throws(() => readBoundaryReport({ ...report(), candidates: [candidate, candidate] }, stage), /Invalid/);
  assert.throws(() => readBoundaryReport({ ...report(), candidates: [{ ...candidate, segments: 200001, positions: new Array(200001 * 6).fill(0) }] }, stage), /limit/);
});

test("cosmetic closures require matching provenance and valid indexed triangles", () => {
  const cap = { version: 1, kind: "visual-closure", display_only: true, stage: "01", model_bytes: 100, texture_sha256: "photo",
    surfaces: [{ candidate_id: 1, positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] }] };
  assert.equal(readVisualClosure(cap, stage), cap);
  assert.equal(readVisualClosure(cap, { ...stage, bytes: 80, closure_model_bytes: 100 }), cap);
  assert.throws(() => readVisualClosure(cap, { ...stage, bytes: 80 }), /match/);
  assert.throws(() => readVisualClosure({ ...cap, texture_sha256: "other" }, { ...stage, bytes: 80, closure_model_bytes: 100 }), /match/);
  assert.throws(() => readVisualClosure({ ...cap, display_only: false }, stage), /match/);
  assert.throws(() => readVisualClosure({ ...cap, stage: "02" }, stage), /match/);
  for (const changes of [{ indices: [0, 1, 3] }, { indices: [0, 1, -1] }, { indices: [0, 1] }, { positions: [Infinity, 0, 0] }]) {
    assert.throws(() => readVisualClosure({ ...cap, surfaces: [{ ...cap.surfaces[0], ...changes }] }, stage), /Invalid/);
  }
});
