import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compiledModule } from "./render-module.mjs";
const { describeTaskFailure, taskFailureLogs } = await import(compiledModule(new URL("../src/taskFailure.ts", import.meta.url)));
const { WorkflowStatus } = await import(compiledModule(new URL("../src/ImageWorkflow.tsx", import.meta.url)));

test("known failures give distinct recovery advice without guessing from a generic HTTP error", () => {
  for (const [message, kind] of [
    ["ModuleNotFoundError: No module named 'nrrd'", "dependency"], ["MemoryError", "memory"],
    ["ENOSPC: no space left on device", "disk"], ["TypeError: Failed to fetch", "connection"],
    ["HTTP 404: Prepared dissection could not be loaded.", "missing-file"],
    ["HTTP 500: Prepared dissection could not be loaded.", "server"],
    ["Missing MTL: also select the OBJ's material file.", "bundle"],
    ["Upload expired. Choose the files again.", "incomplete"], ["Stage 08 already exists.", "duplicate"],
    ["Epoch 08 already exists.", "duplicate"],
    ["HTTP 504: request failed", "timeout"], ["Geometry does not match reference", "mismatch"],
    ["Unexpected token '<', is not valid JSON", "response"],
  ]) {
    const result = describeTaskFailure(message);
    assert.equal(result.kind, kind, message);
    assert.ok(result.summary.length < 200);
    assert.ok(result.guidance);
  }
  assert.equal(describeTaskFailure("Preparation failed", ["ModuleNotFoundError: No module named ants"]).kind, "dependency");
  assert.equal(describeTaskFailure("Unexpected geometry").kind, "other");
});

test("raw errors are kept under the collapsed technical log, not used as the user explanation", () => {
  const raw = "Traceback\nC:\\private\\subject.nii.gz\nModuleNotFoundError: No module named 'ants'";
  const html = renderToStaticMarkup(createElement(WorkflowStatus, { status: "failed", title: "Import interrupted", message: raw, logs: [] }));
  const visible = html.split('<details class="workflow-logs">')[0];
  assert.match(visible, /required Python dependency/);
  assert.doesNotMatch(visible, /Traceback|private|ModuleNotFoundError/);
  assert.match(html, /Technical log/);
  assert.match(html, /ModuleNotFoundError/);
  assert.doesNotMatch(html, /<details[^>]*open/);
  assert.deepEqual(taskFailureLogs("error", ["error", "detail"]), ["error", "detail"]);
  assert.deepEqual(taskFailureLogs("error", []), ["error"]);
});

test("a user stop does not acquire failure advice or a retry warning", () => {
  const html = renderToStaticMarkup(createElement(WorkflowStatus, { status: "failed", title: "Import interrupted", message: "Stopped by user" }));
  assert.match(html, /Stopped/);
  assert.doesNotMatch(html, /Review the technical log|role="alert"/);
});
