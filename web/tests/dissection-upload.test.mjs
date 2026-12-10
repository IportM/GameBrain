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
    assert.match(duplicate.body.message, /Epoch 08 already exists/);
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

test("reset clears completed import state and refuses to reset an active upload", async (t) => {
  const { api, call, begin, children, writeOutput } = fixture(t);
  const job = await begin();
  assert.throws(() => api.reset(), /Wait for the dissection import/);
  await call(`/api/dissection/import/${job.body.id}/files/0`, "POST", "glb");
  await call(`/api/dissection/import/${job.body.id}/prepare`, "POST");
  writeOutput(children.at(-1), "01");
  children.at(-1).emit("close", 0);
  assert.equal((await call("/api/dissection/import/status")).body.status, "completed");
  api.reset();
  const status = (await call("/api/dissection/import/status")).body;
  assert.equal(status.status, "idle");
  assert.equal(status.id, null);
  assert.equal(status.stage, undefined);
  assert.equal(status.timings, undefined);
});

test("a batch uploads once, prepares sequentially, and keeps published epochs when a later one fails", async (t) => {
  const { root, call, children, writeOutput, api } = fixture(t);
  const files = ["01.glb", "02.glb", "03.glb"].map((name) => ({ name, size: 3 }));
  const epochs = files.map((file, i) => ({ mesh: file.name, stage: `0${i + 1}` }));
  const begin = await call("/api/dissection/import/begin", "POST", JSON.stringify({ files, epochs }));
  assert.equal(begin.code, 201);
  for (let i = 0; i < files.length; i++) assert.equal((await call(`/api/dissection/import/${begin.body.id}/files/${i}`, "POST", "glb")).code, 200);
  assert.equal((await call(`/api/dissection/import/${begin.body.id}/prepare`, "POST")).code, 202);
  assert.equal(children.length, 1);
  assert.equal(children[0].args[children[0].args.indexOf("--mesh") + 1], "01.glb");
  assert.ok(children[0].args.includes("--visual-closure"));
  writeOutput(children[0], "01"); children[0].emit("close", 0);
  assert.equal(children.length, 2);
  assert.equal(children[1].args[children[1].args.indexOf("--mesh") + 1], "02.glb");
  assert.equal(api.busy(), true);
  children[1].emit("close", 1);
  const failed = (await call("/api/dissection/import/status")).body;
  assert.equal(failed.status, "failed");
  assert.deepEqual(failed.epochs.map((epoch) => epoch.status), ["completed", "failed", "pending"]);
  assert.equal(children.length, 2);
  assert.equal(readFileSync(join(root, "Mesh/imports/prepared/pilot/model.glb"), "utf8"), "glb");
  assert.equal(existsSync(join(root, "Mesh/imports/prepared/stages/02")), false);
  assert.equal(api.busy(), false);
});

test("batch completion retains all epochs, cancellation stops the queue, and duplicate epochs fail before upload", async (t) => {
  const { call, children, writeOutput, api } = fixture(t);
  const files = [{ name: "08.glb", size: 3 }, { name: "09.glb", size: 3 }];
  const epochs = [{ mesh: "08.glb", stage: "08" }, { mesh: "09.glb", stage: "09" }];
  const bad = await call("/api/dissection/import/begin", "POST", JSON.stringify({ files, epochs: epochs.map((epoch) => ({ ...epoch, stage: "08" })) }));
  assert.equal(bad.code, 400);
  const job = await call("/api/dissection/import/begin", "POST", JSON.stringify({ files, epochs }));
  for (let i = 0; i < files.length; i++) await call(`/api/dissection/import/${job.body.id}/files/${i}`, "POST", "glb");
  await call(`/api/dissection/import/${job.body.id}/prepare`, "POST");
  for (let i = 0; i < epochs.length; i++) { writeOutput(children[i], epochs[i].stage); children[i].emit("close", 0); }
  const status = (await call("/api/dissection/import/status")).body;
  assert.equal(status.status, "completed");
  assert.deepEqual(status.epochs.map((epoch) => epoch.status), ["completed", "completed"]);
  assert.deepEqual(status.existingStages, ["08", "09"]);
  const retryDuplicate = await call("/api/dissection/import/begin", "POST", JSON.stringify({ files, epochs }));
  assert.equal(retryDuplicate.code, 400);
  const next = await call("/api/dissection/import/begin", "POST", JSON.stringify({ files, epochs: [{ ...epochs[0], stage: "10" }, { ...epochs[1], stage: "11" }] }));
  for (let i = 0; i < files.length; i++) await call(`/api/dissection/import/${next.body.id}/files/${i}`, "POST", "glb");
  await call(`/api/dissection/import/${next.body.id}/prepare`, "POST");
  api.close();
  children.at(-1).emit("close", 0);
  assert.equal(children.length, 3);
  assert.equal((await call("/api/dissection/import/status")).body.status, "failed");
});

test("existing epochs can prepare separate closures under the shared task lock without reimporting a mesh", async (t) => {
  const { root, call, children, writeOutput, api } = fixture(t);
  const job = await call("/api/dissection/import/begin", "POST", JSON.stringify({ files: [{ name: "08.glb", size: 3 }], stage: "08", visualClosure: false }));
  await call(`/api/dissection/import/${job.body.id}/files/0`, "POST", "glb");
  await call(`/api/dissection/import/${job.body.id}/prepare`, "POST");
  assert.equal(children[0].args.includes("--visual-closure"), false);
  writeOutput(children[0], "08"); children[0].emit("close", 0);
  const original = readFileSync(join(root, "Mesh/imports/prepared/stages/08/model.glb"));
  const bad = await call("/api/dissection/import/closure", "POST", JSON.stringify({ stage: "../08", imported: true }));
  assert.equal(bad.code, 400);
  const start = () => call("/api/dissection/import/closure", "POST", JSON.stringify({ stage: "08", imported: true }));
  assert.equal((await start()).code, 202);
  assert.equal((await start()).code, 409);
  assert.equal(api.busy(), true);
  assert.ok(children[1].args.includes("--folder"));
  assert.equal(children[1].args[children[1].args.indexOf("--folder") + 1], join(root, "Mesh/imports/prepared/stages/08"));
  children[1].emit("close", 0);
  assert.equal((await call("/api/dissection/import/status")).body.mode, "closure");
  assert.equal((await call("/api/dissection/import/status")).body.status, "completed");
  assert.deepEqual(readFileSync(join(root, "Mesh/imports/prepared/stages/08/model.glb")), original);
});

for (const specimen of ["bradipho-01", "bradipho-02"]) test(`reference closure jobs stay in ${specimen} and preserve all model bytes`, async (t) => {
  const { root, call, children } = fixture(t);
  const personal = join(root, "Mesh/prepared/pilot"); mkdirSync(personal, { recursive: true });
  writeFileSync(join(personal, "model.glb"), "original");
  const specimenFolder=specimen.replace("bradipho-","spc-");
  const modelFolders = [join(root, `Bradipho/prepared/${specimenFolder}/pilot`), join(root, `Bradipho/prepared/${specimenFolder}/stages/08`)];
  for (const [i, folder] of modelFolders.entries()) {
    mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, "model.glb"), "reference");
    writeFileSync(join(folder, "manifest.json"), JSON.stringify({ version: 2, stage: i ? "08" : "01", bytes: 9,
      bounds: [[0, 0, 0], [1, 1, 1]], texture_sha256: "synthetic", specimen, bradipho_preparation: 1 }));
  }
  for (const body of [
    { specimen: "../other", epochs: [{ stage: "01" }] },
    { specimen, epochs: [{ stage: "../01" }] },
    { specimen, epochs: [{ stage: "01", imported: true }] },
  ]) assert.equal((await call("/api/dissection/import/closure", "POST", JSON.stringify(body))).code, 400);
  assert.equal(children.length, 0);
  const result = await call("/api/dissection/import/closure", "POST", JSON.stringify({ specimen, epochs: [{ stage: "01" }, { stage: "08" }] }));
  assert.equal(result.code, 202); assert.equal(result.body.specimen, specimen);
  for (const [i, folder] of modelFolders.entries()) {
    assert.equal(children[i].args[children[i].args.indexOf("--folder") + 1], folder);
    children[i].emit("close", 0);
    assert.equal(readFileSync(join(folder, "model.glb"), "utf8"), "reference");
  }
  const status = (await call("/api/dissection/import/status")).body;
  assert.equal(status.status, "completed"); assert.equal(status.specimen, specimen);
  assert.equal(readFileSync(join(root, "Mesh/prepared/pilot/model.glb"), "utf8"), "original");
});

test("fill all epochs skips valid caps and processes the remaining prepared/imported epochs sequentially", async (t) => {
  const { root, call, children } = fixture(t);
  const entries = [{ stage: "08", imported: true }, { stage: "09", imported: false }, { stage: "10", imported: true }];
  const folders = entries.map((entry) => join(root, entry.imported ? "Mesh/imports/prepared/stages" : "Mesh/prepared/stages", entry.stage));
  for (let i = 0; i < entries.length; i++) {
    mkdirSync(folders[i], { recursive: true });
    writeFileSync(join(folders[i], "model.glb"), "glb");
    writeFileSync(join(folders[i], "manifest.json"), JSON.stringify({ version: 2, stage: entries[i].stage, bytes: 3,
      bounds: [[0, 0, 0], [1, 1, 1]], texture_sha256: "synthetic", source_file: `epoch-${entries[i].stage}.glb` }));
  }
  const closure = join(folders[0], "closure.json");
  writeFileSync(closure, JSON.stringify({ version: 1, kind: "visual-closure", display_only: true, stage: "08", model_bytes: 3, texture_sha256: "synthetic",
    surfaces: [{ candidate_id: 1, positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] }] }));
  const capBytes = readFileSync(closure);
  const start = () => call("/api/dissection/import/closure", "POST", JSON.stringify({ epochs: entries }));
  assert.equal((await start()).code, 202);
  assert.equal(children.length, 1);
  assert.equal(children[0].args[children[0].args.indexOf("--stage") + 1], "09");
  assert.deepEqual((await call("/api/dissection/import/status")).body.epochs.map((entry) => entry.status), ["completed", "running", "pending"]);
  children[0].emit("close", 0);
  assert.equal(children.length, 2);
  assert.equal(children[1].args[children[1].args.indexOf("--stage") + 1], "10");
  children[1].emit("close", 0);
  assert.equal((await call("/api/dissection/import/status")).body.status, "completed");
  assert.deepEqual((await call("/api/dissection/import/status")).body.epochs.map((entry) => entry.status), ["completed", "completed", "completed"]);
  assert.deepEqual(readFileSync(closure), capBytes);
  for (const folder of folders) assert.equal(readFileSync(join(folder, "model.glb"), "utf8"), "glb");
});
