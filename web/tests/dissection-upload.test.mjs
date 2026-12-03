import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { compiledModule } from "./render-module.mjs";
const { createDissectionImport } = await import(compiledModule(new URL("../server/dissectionImport.ts", import.meta.url)));
const { serveDissection } = await import(compiledModule(new URL("../server/dissection.ts", import.meta.url)));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-mesh-upload-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const children = [], uploads = new Set();
  const tasks = { stopping: false, active: () => uploads.size > 0,
    trackUpload(cancel) { uploads.add(cancel); return () => uploads.delete(cancel); },
    spawn(_python, args) {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), args }); children.push(child); return child;
    } };
  const api = createDissectionImport(root, tasks, { python: () => "synthetic-python", busy: () => tasks.active() });
  t.after(() => api.close());
  const call = (path, method = "GET", body = "") => new Promise((done, reject) => {
    const request = Object.assign(new PassThrough(), { url: path, method });
    const response = { statusCode: 200, setHeader() {}, end(text) { done({ code: this.statusCode, body: JSON.parse(text) }); } };
    api.handle(request, response).then((handled) => { if (!handled) reject(new Error("Missing import route")); }).catch(reject);
    request.end(body);
  });
  const begin = (files = [{ name: "surface.glb", size: 3 }], stage = "01") => call("/api/dissection/import/begin", "POST", JSON.stringify({ files, stage }));
  const writeOutput = (child, stage, bytes = "glb") => {
    const output = child.args[child.args.indexOf("--output") + 1]; mkdirSync(output, { recursive: true });
    writeFileSync(join(output, "model.glb"), bytes);
    writeFileSync(join(output, "manifest.json"), JSON.stringify({ version: 2, stage, bytes: bytes.length,
      bounds: [[10, 20, 30], [11, 21, 31]], texture_size: [1, 1], triangles: 1, vertices: 3, texture_sha256: "synthetic" }));
  };
  return { root, api, call, begin, children, uploads, writeOutput };
}

test("files stream to an isolated job and a successful preparation appends a stage without changing existing data", async (t) => {
  const { root, api, call, begin, children, writeOutput } = fixture(t);
  const original = join(root, "Mesh", "prepared", "pilot", "model.glb"); mkdirSync(dirname(original), { recursive: true }); writeFileSync(original, "original");
  for (const stage of ["01", "02"]) {
    const job = await begin(undefined, stage); assert.equal(job.code, 201);
    assert.equal((await begin()).code, 409);
    assert.equal((await call(`/api/dissection/import/${job.body.id}/prepare`, "POST")).code, 409);
    assert.equal((await call(`/api/dissection/import/${job.body.id}/files/0`, "POST", "glb")).code, 200);
    assert.equal((await call(`/api/dissection/import/${job.body.id}/prepare`, "POST")).code, 202);
    const child = children.at(-1); writeOutput(child, stage);
    const output = child.args[child.args.indexOf("--output") + 1];
    writeFileSync(join(output, "timings.json"), JSON.stringify({ version: 1, elapsed_seconds: 1.25, stages: [{ name: "Full: read OBJ", seconds: 1, completed: true }] }));
    child.emit("close", 0);
    const completed = (await call("/api/dissection/import/status")).body;
    assert.equal(completed.status, "completed");
    assert.equal(completed.timings.python_seconds, 1.25);
    assert.equal(completed.timings.stages[0].name, "Full: read OBJ");
    for (const key of ["upload_seconds", "preparation_seconds", "publication_seconds", "total_seconds"]) assert.ok(completed.timings[key] >= 0);
    const savedTiming = JSON.parse(readFileSync(join(root, "Mesh/imports/jobs", job.body.id, "preparation-timings.json"), "utf8"));
    assert.equal(savedTiming.status, "completed"); assert.equal(savedTiming.python_seconds, 1.25);
    assert.equal(api.busy(), false);
    assert.equal(readFileSync(join(root, "Mesh/imports/jobs", job.body.id, "source/surface.glb"), "utf8"), "glb");
  }
  assert.equal(readFileSync(original, "utf8"), "original");
  let result;
  serveDissection({ url: "/api/dissection/stages", method: "GET" }, { setHeader() {}, end(text) { result = JSON.parse(text); } }, root);
  assert.equal(result.series.id, "imported-dissection");
  assert.deepEqual(result.series.stages.map((stage) => stage.stage), ["01", "02"]);
  assert.match(result.series.stages[0].model_url, /^\/api\/dissection\/imported\/stages\//);
});

test("invalid selections, oversized streams, failed preparation and cancellation never publish a stage", async (t) => {
  const { root, call, begin, children, uploads, writeOutput } = fixture(t);
  assert.equal((await begin([{ name: "../../escape.obj", size: 3 }])).code, 400);
  let job = await begin();
  assert.equal((await call(`/api/dissection/import/${job.body.id}/files/0`, "POST", "too long")).code, 400);
  assert.equal(children.length, 0);
  job = await begin();
  await call(`/api/dissection/import/${job.body.id}/files/0`, "POST", "glb");
  await call(`/api/dissection/import/${job.body.id}/prepare`, "POST");
  children.at(-1).stderr.write("Missing associated file"); children.at(-1).emit("close", 1);
  assert.equal((await call("/api/dissection/import/status")).body.status, "failed");
  job = await begin();
  await call(`/api/dissection/import/${job.body.id}/files/0`, "POST", "glb");
  await call(`/api/dissection/import/${job.body.id}/prepare`, "POST");
  writeOutput(children.at(-1), "01");
  for (const cancel of [...uploads]) cancel(); children.at(-1).emit("close", 0);
  assert.equal((await call("/api/dissection/import/status")).body.message, "Stopped by user");
  assert.equal(existsSync(join(root, "Mesh/imports/prepared/pilot")), false);
});

test("stage numbers allow gaps and suffixes, sort correctly and refuse duplicates without altering prepared files", async (t) => {
  const { root, call, begin, children, writeOutput } = fixture(t);
  for (const stage of ["01", "05", "08", "08b", "02"]) {
    const job = await begin(undefined, stage);
    assert.equal(job.code, 201);
    assert.equal(job.body.stage, stage);
    await call(`/api/dissection/import/${job.body.id}/files/0`, "POST", "glb");
    await call(`/api/dissection/import/${job.body.id}/prepare`, "POST");
    writeOutput(children.at(-1), stage);
    children.at(-1).emit("close", 0);
  }
  const existing = join(root, "Mesh/imports/prepared/stages/08/model.glb");
  const original = readFileSync(existing);
  for (const stage of ["8", "08", " 08 "]) {
    const duplicate = await begin(undefined, stage);
    assert.equal(duplicate.code, 409);
    assert.match(duplicate.body.message, /Stage 08 already exists/);
    assert.deepEqual(readFileSync(existing), original);
  }
  for (const stage of [undefined, "", "0", "00", "100", "../08", "8bb", 8]) {
    const result = await call("/api/dissection/import/begin", "POST", JSON.stringify({ files: [{ name: "a.glb", size: 3 }], stage }));
    assert.equal(result.code, 400);
  }
  assert.equal(children.length, 5);
  let result;
  serveDissection({ url: "/api/dissection/stages", method: "GET" }, { setHeader() {}, end(text) { result = JSON.parse(text); } }, root);
  assert.deepEqual(result.series.stages.map((stage) => stage.stage), ["01", "02", "05", "08", "08b"]);
  assert.deepEqual((await call("/api/dissection/import/status")).body.existingStages, ["01", "02", "05", "08", "08b"]);
});

test("publication checks the chosen stage again rather than overwriting a competing output", async (t) => {
  const { root, call, begin, children, writeOutput } = fixture(t);
  const job = await begin(undefined, "8B");
  assert.equal(job.body.stage, "08b");
  await call(`/api/dissection/import/${job.body.id}/files/0`, "POST", "glb");
  await call(`/api/dissection/import/${job.body.id}/prepare`, "POST");
  writeOutput(children.at(-1), "08b");
  const destination = join(root, "Mesh/imports/prepared/stages/08b");
  mkdirSync(destination, { recursive: true }); writeFileSync(join(destination, "model.glb"), "existing");
  children.at(-1).emit("close", 0);
  assert.equal((await call("/api/dissection/import/status")).body.status, "failed");
  assert.equal(readFileSync(join(destination, "model.glb"), "utf8"), "existing");
});
