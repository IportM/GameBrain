import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { experiment } from "./helpers/connectivity-fixture.mjs";

const { module: { importApi } } = await runnerImport(fileURLToPath(new URL("../server/plugin.ts", import.meta.url)), { configFile: false });

const coreManifest = { template: "registration_allen_ccf2017_100um.nii.gz", transform_type: "antsRegistrationSyN[s]" };
const labelsManifest = { slice_counts: { coronal: 5, sagittal: 7, axial: 3 }, available_regions: [7] };

async function subjectFixture(t, { warmWorker = false, stop, beforeStart } = {}) {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-subject-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Offline fixture"); });
  const write = (path, data = {}) => {
    mkdirSync(dirname(path), { recursive: true });
    if (path.endsWith(join("web", "manifest.json")) && path.includes(join("registration", "imports"))) data = { shape: [5, 3, 7], ...data };
    writeFileSync(path, JSON.stringify(data));
  };
  const registration = join(root, "registration");
  const subjectA = join(registration, "imports", "A", "registration");
  write(join(subjectA, "..", "web", "manifest.json"), { subject: "A" });
  write(join(subjectA, "registration_manifest.json"), coreManifest);
  write(join(subjectA, "native-web", "manifest.json"), labelsManifest);
  experiment(join(registration, "connectivity"), 42, 25, 50, 3);
  for (const script of ["prepare_native_import.py", "map_connectivity_to_image.py"]) write(join(registration, "src", script));
  write(join(subjectA, "allen_labels_in_input_space.nii.gz"));
  if (warmWorker) {
    write(join(registration, "src", "native_region_worker.py"));
    write(join(subjectA, "native-web", "detailed-labels.npy"));
  }
  const children = [];
  const uploads = new Set();
  const ready = { status: "ready", selected: { python: process.execPath } };
  beforeStart?.({ write, subjectA, registration });
  const tasks = {
    stopping: false,
    active: () => uploads.size > 0,
    trackUpload(cancel) { uploads.add(cancel); return () => uploads.delete(cancel); },
    stop,
    async stopAll() { for (const cancel of uploads) cancel(); },
    spawn(_command, args) {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), args });
      children.push(child);
      return child;
    },
  };
  let middleware;
  const restart = async () => {
    const api = importApi(root, { check: async () => ready, getReport: () => ready }, tasks);
    api.configureServer({ middlewares: { use(fn) { middleware = fn; } } });
    await Promise.resolve();
  };
  await restart();
  function request(method, url, hold = false, extraHeaders = {}) {
    const stream = Object.assign(new PassThrough(), {
      method, url, headers: { host: "localhost", "x-file-name": "B.nii", ...extraHeaders }, socket: { remoteAddress: "127.0.0.1" },
    });
    const headers = new Map();
    let handled;
    const ended = new Promise((done, fail) => {
      const res = { statusCode: 200, setHeader(key, value) { headers.set(key, value); }, end(text) {
        let body = text;
        if (!headers.get("Content-Type")?.startsWith("text/csv")) {
          try { body = JSON.parse(text); } catch { /* Some asset routes return plain text. */ }
        }
        done({ code: this.statusCode, body, headers });
      } };
      handled = middleware(stream, res, () => fail(new Error("Missing route: " + url)));
    });
    const response = Promise.all([ended, handled]).then(([result]) => result);
    if (!hold) stream.end();
    return { stream, response };
  }
  const call = (method, url) => request(method, url).response;
  return { write, registration, subjectA, children, call, request, restart };
}

test("restart skips malformed or incomplete Allen experiments and restores the last usable one", async (t) => {
  const { call } = await subjectFixture(t, { beforeStart({ registration }) {
    const root = join(registration, "connectivity");
    const broken = experiment(root, 44);
    writeFileSync(join(broken, "manifest.json"), "{");
    const incomplete = experiment(root, 43);
    rmSync(join(incomplete, "overlays", "projection", "coronal", "coronal-000.webp"));
    utimesSync(join(root, "42", "web", "manifest.json"), 1, 1);
  } });
  assert.equal((await call("GET", "/api/connectivity/status")).body.experimentId, 42);
  assert.deepEqual((await call("GET", "/api/connectivity/library")).body.results.map(({ id }) => id), [42]);
  for (const id of [43, 44]) {
    assert.equal((await call("GET", "/api/connectivity/viewer/volumes/projection.bin?experiment=" + id)).code, 404);
  }
});

test("an Allen map is published only after successful preparation and validation, not on cancel or a partial run", async (t) => {
  const { request, call, registration, children, restart } = await subjectFixture(t, {
    beforeStart({ write, registration }) { write(join(registration, "src", "prepare_connectivity_experiment.py")); },
    stop: async (child) => child.emit("close", 0),
  });
  const root = join(registration, "connectivity");
  const start = () => request("POST", "/api/connectivity/start", false, { "x-experiment-id": "43" }).response;
  const stage = () => experiment(root, 43, 25, 50, 3, "manifest.pending.json");
  const status = () => call("GET", "/api/connectivity/status").then(({ body }) => body);
  const viewer = "/api/connectivity/viewer/volumes/projection.bin?experiment=43";
  assert.equal((await start()).code, 202);
  assert.ok(children.at(-1).args.includes("--defer-publication"));
  stage();
  assert.equal((await call("GET", viewer)).code, 404);
  assert.equal((await call("DELETE", "/api/connectivity/cancel")).code, 202);
  await restart();
  assert.equal((await status()).experimentId, 42);
  assert.equal((await start()).code, 202);
  const web = stage();
  rmSync(join(web, "overlays", "injection", "axial", "axial-000.png"));
  children.at(-1).emit("close", 0);
  assert.equal((await status()).status, "failed");
  assert.equal((await status()).hasViewerAssets, false);
  assert.ok(!existsSync(join(web, "manifest.json")));
  assert.equal((await start()).code, 202);
  stage();
  children.at(-1).emit("close", 0);
  assert.equal((await status()).hasViewerAssets, true);
  assert.equal((await call("GET", viewer)).code, 200);
  utimesSync(join(root, "42", "web", "manifest.json"), 1, 1);
  await restart();
  assert.equal((await status()).experimentId, 43);
  assert.equal((await start()).code, 200);
  assert.equal(children.length, 3);
});

test("native projection stays with its subject through a rejected, failed or successful additional import", async (t) => {
  const { write, subjectA, children, call, request } = await subjectFixture(t);
  const native = "/api/connectivity/native/start";
  const upload = "/api/import/start";
  const status = "/api/connectivity/status";
  assert.equal((await call("POST", native)).code, 202);
  for (const [method, url] of [["POST", upload], ["DELETE", "/api/import/current"], ["POST", "/api/allen-registration/start"]]) {
    assert.equal((await call(method, url)).code, 409);
  }
  assert.equal(children.length, 1);
  const oldMap = join(subjectA, "native-connectivity", "42", "web", "manifest.json");
  write(oldMap, { experiment_id: 42, source_resolution_um: 25 });
  children[0].emit("close", 0);
  const uploadB = request("POST", upload, true);
  assert.equal((await call("POST", native)).code, 409);
  assert.equal((await call("DELETE", "/api/session")).code, 409);
  uploadB.stream.end("fixture");
  assert.equal((await uploadB.response).code, 202);
  assert.equal((await call("POST", native)).code, 409);
  children[1].emit("close", 1);
  assert.equal((await call("GET", "/api/import/status")).body.viewerManifest.subject, "A");
  assert.equal((await call("GET", "/api/allen-registration/status")).body.status, "completed");
  assert.equal((await call("GET", status)).body.hasNativeViewerAssets, true);
  assert.equal((await call("POST", upload)).code, 202);
  const child = children.at(-1);
  write(join(child.args[child.args.indexOf("--output") + 1], "manifest.json"), { subject: "B" });
  child.emit("close", 0);
  assert.equal((await call("GET", "/api/import/status")).body.viewerManifest.subject, "B");
  const result = (await call("GET", status)).body;
  assert.equal(result.nativeStatus, "idle");
  assert.equal(result.hasNativeViewerAssets, false);
  assert.deepEqual(result.nativeLogTail, []);
  assert.equal(result.experimentId, null);
  assert.equal(result.hasViewerAssets, false);
  assert.ok(existsSync(oldMap));
  assert.equal((await call("POST", "/api/spaces/A/activate")).code, 200);
  assert.equal((await call("GET", status)).body.hasNativeViewerAssets, true);
  assert.equal((await call("GET", status)).body.experimentId, 42);
  assert.equal((await call("GET", "/api/import/status")).body.viewerManifest.subject, "A");
});

test("native space switching restores separate files, rejects stale tabs and deletes only the active space", async (t) => {
  const { call, request, restart, write, registration, subjectA } = await subjectFixture(t);
  const imports = join(registration, "imports");
  write(join(imports, "B", "web", "manifest.json"), { subject: "B", import_mode: "native", native: {} });
  write(join(imports, "B", "modalities", "map", "manifest.json"), { name: "B map" });
  const aBefore = readFileSync(join(subjectA, "registration_manifest.json"), "utf8");
  assert.equal((await request("POST", "/api/spaces/B/activate", false, { "x-gamebrain-space": "A" }).response).code, 200);
  assert.equal((await call("GET", "/api/import/status")).body.viewerManifest.subject, "B");
  assert.equal((await call("GET", "/api/allen-registration/status")).body.hasNativeAssets, false);
  const stale = await request("DELETE", "/api/import/current", false, { "x-gamebrain-space": "A" }).response;
  assert.equal(stale.code, 409); assert.equal(stale.headers.get("X-GameBrain-Space-Changed"), "1");
  assert.ok(existsSync(join(imports, "B")));
  await restart();
  assert.equal((await call("GET", "/api/spaces")).body.activeId, "B");
  assert.equal((await call("DELETE", "/api/import/current")).code, 200);
  assert.ok(!existsSync(join(imports, "B")));
  assert.equal(readFileSync(join(subjectA, "registration_manifest.json"), "utf8"), aBefore);
  assert.equal((await call("GET", "/api/spaces")).body.activeId, "A");
});

test("switching is blocked while measurements or uploads hold the current space; full libraries reject uploads", async (t) => {
  const { call, request, write, registration, subjectA } = await subjectFixture(t);
  for (const id of ["B", "C", "D", "E"]) write(join(registration, "imports", id, "web", "manifest.json"));
  assert.equal((await call("POST", "/api/import/start")).code, 409);
  write(join(subjectA, "..", "modalities", "T1", "manifest.json"), { name: "T1" });
  write(join(subjectA, "..", "modalities", "T1", "prepared.nii.gz"));
  const pending = request("POST", "/api/modalities/T1/export-values", true);
  assert.equal((await call("POST", "/api/spaces/B/activate")).code, 409);
  pending.stream.end("invalid"); assert.equal((await pending.response).code, 400);
  assert.equal((await call("POST", "/api/spaces/B/activate")).code, 200);
});

test("RARE and FA retain their own experiment and prepared files through switches and server restarts", async (t) => {
  const { call, request, restart, write, registration, subjectA, children } = await subjectFixture(t);
  assert.equal((await call("POST", "/api/spaces/A/activate")).code, 200);
  const imports = join(registration, "imports");
  const fa = join(imports, "FA");
  write(join(fa, "web", "manifest.json"), { import_mode: "native", native: { image_kind: "rgb" } });
  write(join(fa, "registration", "registration_manifest.json"), coreManifest);
  write(join(fa, "registration", "native-web", "manifest.json"), { ...labelsManifest, available_regions: [9] });
  const saved = new Map();
  for (const [root, files] of [[join(subjectA, ".."), ["input.nii.gz", "modalities/T1/manifest.json", "registration/allen_labels_in_input_space.nii.gz"]],
    [fa, ["input.nii.gz", "web/native-fa.json", "web/native-rgb.json", "web/tractograms/bundle/manifest.json", "web/tractograms/bundle/positions.bin", "registration/allen_labels_in_input_space.nii.gz"]]]) {
    for (const file of files) {
      const path = join(root, file);
      write(path, { name: file, source_file: file, fixture: root });
      saved.set(path, readFileSync(path));
    }
  }
  experiment(join(registration, "connectivity"), 43, 25, 50, 3);
  const select = (id) => request("POST", "/api/connectivity/start", false, { "x-experiment-id": String(id) }).response;
  assert.equal((await select(42)).code, 200);
  await restart();
  assert.equal((await call("GET", "/api/connectivity/status")).body.experimentId, 42);
  assert.equal((await call("POST", "/api/spaces/FA/activate")).code, 200);
  assert.equal((await select(43)).code, 200);
  await restart();
  assert.equal((await call("GET", "/api/spaces")).body.activeId, "FA");
  assert.equal((await call("GET", "/api/connectivity/status")).body.experimentId, 43);
  assert.deepEqual((await call("GET", "/api/allen-registration/status")).body.nativeRegionIds, [9]);
  for (let i = 0; i < 3; i++) {
    assert.equal((await call("POST", "/api/spaces/A/activate")).code, 200);
    assert.equal((await call("GET", "/api/connectivity/status")).body.experimentId, 42);
    assert.equal((await call("GET", "/api/modalities/status")).body.modalities.length, 1);
    assert.deepEqual((await call("GET", "/api/allen-registration/status")).body.nativeRegionIds, [7]);
    assert.equal((await call("POST", "/api/spaces/FA/activate")).code, 200);
    assert.equal((await call("GET", "/api/connectivity/status")).body.experimentId, 43);
    assert.equal((await call("GET", "/api/modalities/status")).body.modalities.length, 0);
  }
  for (const [path, bytes] of saved) assert.deepEqual(readFileSync(path), bytes, path);
  assert.equal(children.length, 0);
  rmSync(join(registration, "connectivity", "43"), { recursive: true });
  await restart();
  const missing = (await call("GET", "/api/connectivity/status")).body;
  assert.equal(missing.experimentId, null);
  assert.equal(missing.hasViewerAssets, false);
});

test("an explicitly empty space cannot inherit the experiment of the previously active space", async (t) => {
  const { call, request, restart, write, registration } = await subjectFixture(t);
  write(join(registration, "imports", "empty", "web", "manifest.json"));
  write(join(registration, "imports", "empty", "space.json"), { fileName: "empty.nii.gz", experimentId: null });
  assert.equal((await request("POST", "/api/connectivity/start", false, { "x-experiment-id": "42" }).response).code, 200);
  assert.equal((await call("POST", "/api/spaces/empty/activate")).code, 200);
  assert.equal((await call("GET", "/api/connectivity/status")).body.experimentId, null);
  await restart();
  assert.equal((await call("GET", "/api/connectivity/status")).body.experimentId, null);
  assert.equal((await call("POST", "/api/spaces/A/activate")).code, 200);
  assert.equal((await call("GET", "/api/connectivity/status")).body.experimentId, 42);
});

test("removed session import cannot start a job and historical prepared modalities remain readable", async (t) => {
  const { call, request, write, subjectA, children } = await subjectFixture(t);
  const old = join(subjectA, "..", "sessions", "old-session", "manifest.json");
  write(old, { forward_transforms: ["forward.mat"], preview_modality_id: "old-preview" });
  write(join(subjectA, "..", "modalities", "old-preview", "manifest.json"), {
    name: "Historical RARE", source_file: "old.nii.gz", geometry_status: "registered", session_id: "old-session",
  });
  assert.equal((await call("POST", "/api/sessions/import")).code, 410);
  for (const alignment of ["session-rare-aligned", "same-session-aligned", ""]) {
    assert.equal((await request("POST", "/api/modalities/import", false, {
      "x-modality-alignment": alignment, "x-session-id": "old-session",
    }).response).code, 422);
  }
  assert.equal(children.length, 0);
  const status = (await call("GET", "/api/modalities/status")).body;
  assert.ok(!("sessions" in status));
  assert.equal(status.modalities[0].geometryStatus, "registered");
  assert.equal((await call("DELETE", "/api/modalities/old-preview")).code, 200);
  assert.ok(existsSync(old));
});

test("confirmed modality import uses only the active reference without session transforms", async (t) => {
  const { request, write, registration, subjectA, children } = await subjectFixture(t);
  write(join(subjectA, "..", "input.nii.gz"));
  write(join(subjectA, "..", "extraction", "brain_mask.nii.gz"));
  write(join(registration, "src", "prepare_modality_import.py"));
  const upload = request("POST", "/api/modalities/import", true, {
    "x-modality-alignment": "reference-aligned", "x-modality-name": "T1", "content-length": "7",
  });
  upload.stream.end("fixture");
  for (let i = 0; !children.length && i < 100; i++) await new Promise((done) => setTimeout(done, 5));
  const child = children[0];
  assert.ok(child);
  assert.equal(child.args[child.args.indexOf("--reference") + 1], join(subjectA, "..", "input.nii.gz"));
  assert.ok(!child.args.includes("--session-dir"));
  const output = child.args[child.args.indexOf("--output") + 1];
  write(join(output, "manifest.json"), { name: "T1", geometry_status: "compatible" });
  child.emit("close", 0);
  assert.equal((await upload.response).code, 201);
});

test("native import uses scalar preparation instead of brain extraction", async (t) => {
  const { write, registration, request, call, children } = await subjectFixture(t);
  write(join(registration, "src", "prepare_native_viewer.py"));
  const upload = request("POST", "/api/import/start", true, { "x-import-mode": "native" });
  upload.stream.end("synthetic NIfTI");
  assert.equal((await upload.response).code, 202);
  const child = children.at(-1);
  assert.ok(child.args[0].endsWith("prepare_native_viewer.py"));
  const output = child.args[child.args.indexOf("--output") + 1];
  write(join(output, "manifest.json"), { import_mode: "native", native: { shape: [3, 4, 5] } });
  child.emit("close", 0);
  assert.equal((await call("GET", "/api/import/status")).body.viewerManifest.import_mode, "native");
  assert.equal((await call("GET", "/api/allen-registration/status")).body.hasNativeAssets, false);
});

test("envelope creation prevents subject deletion and reuses its display-only output", async (t) => {
  const { write, subjectA, request, call, children } = await subjectFixture(t, { beforeStart({ write, subjectA }) {
    write(join(subjectA, "..", "web", "manifest.json"), { import_mode: "native", native: {} });
  } });
  const running = request("POST", "/api/import/envelope").response;
  assert.equal((await call("DELETE", "/api/import/current")).code, 409);
  assert.equal((await call("DELETE", "/api/session")).code, 409);
  assert.equal((await call("POST", "/api/import/start")).code, 409);
  write(join(subjectA, "..", "web", "signal-envelope.glb"));
  write(join(subjectA, "..", "web", "signal-envelope-mask.bin"));
  write(join(subjectA, "..", "web", "signal-envelope.json"), { display_only: true, method: "signal-envelope-v2" });
  children[0].emit("close", 0);
  assert.equal((await running).body.display_only, true);
  assert.equal((await call("POST", "/api/import/envelope")).code, 200);
  assert.equal(children.length, 1);
});

test("RGB attachment locks its reference and publishes only a successful bundle", async (t) => {
  const { write, subjectA, request, call, children } = await subjectFixture(t, { beforeStart({ write, subjectA }) {
    write(join(subjectA, "..", "web", "manifest.json"), { import_mode: "native", native: {} });
  } });
  const web = join(subjectA, "..", "web");
  const attach = () => request("POST", "/api/import/rgb", true, { "content-length": "7", "x-file-name": "RGB.nii.gz" });
  const waitChild = async (count) => {
    for (let attempt = 0; children.length < count && attempt < 100; attempt++) await new Promise((done) => setTimeout(done, 5));
    assert.equal(children.length, count);
    return children.at(-1);
  };
  const upload = attach();
  upload.stream.write("fix");
  assert.equal((await call("DELETE", "/api/import/current")).code, 409);
  assert.equal((await call("DELETE", "/api/session")).code, 409);
  upload.stream.end("ture");
  const child = await waitChild(1);
  assert.ok(child.args[0].endsWith("prepare_native_rgb.py"));
  const out = child.args[child.args.indexOf("--output") + 1];
  write(join(out, "manifest.json"), { version: "first", path: "native-rgb/1/volume.bin" });
  assert.ok(!existsSync(join(web, "native-rgb.json")));
  child.emit("close", 0);
  assert.equal((await upload.response).body.version, "first");
  const before = readFileSync(join(web, "native-rgb.json"), "utf8");
  const bad = attach();
  bad.stream.end("fixture");
  (await waitChild(2)).emit("close", 1);
  assert.equal((await bad.response).code, 422);
  assert.equal(readFileSync(join(web, "native-rgb.json"), "utf8"), before);
  assert.equal((await call("GET", "/api/import/status")).body.viewerManifest.import_mode, "native");
});

test("tractograms are listed only after their own preparation succeeds", async (t) => {
  const { write, subjectA, request, call, children } = await subjectFixture(t, { beforeStart({ write, subjectA }) {
    write(join(subjectA, "..", "web", "manifest.json"), { import_mode: "native", native: {} });
  } });
  const upload = request("POST", "/api/import/tractograms", true, { "content-length": "7", "x-file-name": "AC.trk" });
  upload.stream.end("fixture");
  for (let attempt = 0; children.length === 0 && attempt < 100; attempt++) await new Promise((done) => setTimeout(done, 5));
  const child = children[0];
  assert.ok(child.args[0].endsWith("prepare_native_tractogram.py"));
  const directory = child.args[child.args.indexOf("--output") + 1];
  const id = directory.split(/[\\/]/).at(-1);
  write(join(directory, "manifest.pending.json"), { id, source_file: "AC.trk" });
  write(join(directory, "positions.bin"));
  assert.equal((await call("GET", "/api/import/tractograms")).body.results.length, 0);
  assert.equal((await call("GET", `/api/import/tractograms/${id}/positions.bin`)).code, 404);
  assert.equal((await call("DELETE", "/api/session")).code, 409);
  child.emit("close", 0);
  assert.equal((await upload.response).body.id, id);
  assert.equal((await call("GET", "/api/import/tractograms")).body.results[0].source_file, "AC.trk");
  assert.equal((await call("GET", "/api/import/status")).body.viewerManifest.import_mode, "native");
  assert.ok(existsSync(subjectA));
});

test("CSV and statistics hold their own files, not other modalities, until the last reader finishes", async (t) => {
  const { write, subjectA, call, request, children } = await subjectFixture(t);
  const directory = join(subjectA, "..", "modalities", "T1");
  write(join(directory, "manifest.json"), { name: "T1 map" });
  write(join(directory, "prepared.nii.gz"));
  write(join(directory, "..", "T2", "manifest.json"), { name: "T2" });
  const csv = request("POST", "/api/modalities/T1/export-values?includeZeros=1", true);
  for (const url of ["/api/session", "/api/import/current", "/api/modalities/T1"]) {
    assert.equal((await call("DELETE", url)).code, 409);
  }
  assert.equal((await call("POST", "/api/allen-registration/start")).code, 409);
  assert.equal((await call("DELETE", "/api/modalities/T2")).code, 200);
  assert.ok(!existsSync(join(directory, "..", "T2")));
  assert.equal(children.length, 0);
  const stats = call("GET", "/api/modalities/T1/statistics/7");
  csv.stream.end(JSON.stringify({ regionIds: [7, 7, 9] }));
  await new Promise((done) => setImmediate(done));
  const [statProcess, csvProcess] = children;
  assert.ok(csvProcess.args.includes("--include-zeros"));
  assert.equal(csvProcess.args[csvProcess.args.indexOf("--region-ids") + 1], "7,9");
  statProcess.stderr.write("Measurement failed");
  statProcess.emit("close", 1);
  assert.equal((await stats).code, 422);
  assert.equal((await call("DELETE", "/api/modalities/T1")).code, 409);
  assert.ok(existsSync(join(directory, "prepared.nii.gz")));
  csvProcess.stdout.write("region_id,mean\n7,12\n");
  csvProcess.emit("close", 0);
  const result = await csv.response;
  assert.equal(result.body, "\uFEFFregion_id,mean\n7,12\n");
  assert.match(result.headers.get("Content-Disposition"), /gamebrain-T1-map\.csv/);
  assert.equal((await call("DELETE", "/api/modalities/T1")).code, 200);
  assert.ok(!existsSync(directory));
});

test("measurements cannot read labels while registration is rewriting them", async (t) => {
  const { write, subjectA, registration, call, children } = await subjectFixture(t);
  const modality = join(subjectA, "..", "modalities", "T1");
  write(join(modality, "manifest.json"), { name: "T1" });
  write(join(modality, "prepared.nii.gz"));
  write(join(registration, "src", "map_allen_to_image.py"));
  write(join(subjectA, "..", "extraction", "brain_extracted.nii.gz"));
  assert.equal((await call("POST", "/api/allen-registration/start")).code, 202);
  assert.equal((await call("GET", "/api/modalities/T1/statistics/7")).code, 409);
  assert.equal((await call("POST", "/api/modalities/T1/export-values")).code, 409);
  assert.equal(children.length, 1);
  write(join(subjectA, "registration_manifest.json"), coreManifest);
  write(join(subjectA, "native-web", "manifest.json"), labelsManifest);
  children[0].emit("close", 0);
  const stats = call("GET", "/api/modalities/T1/statistics/7");
  children[1].stdout.write('{"mean":12}');
  children[1].emit("close", 0);
  assert.deepEqual((await stats).body, { mean: 12 });
});

test("an interrupted full registration stays unpublished across restarts until fresh results exist", async (t) => {
  const { write, subjectA, call, restart, children } = await subjectFixture(t, {
    beforeStart({ write, registration, subjectA }) {
      write(join(subjectA, ".gamebrain-running.json"), { mode: "registration" });
      write(join(subjectA, "..", "extraction", "brain_extracted.nii.gz"));
      write(join(registration, "src", "map_allen_to_image.py"));
      write(join(subjectA, "native-web", "detailed-regions", "7.glb"));
      write(join(subjectA, "native-connectivity", "42", "web", "manifest.json"), { experiment_id: 42, source_resolution_um: 25 });
      write(join(subjectA, "native-connectivity", "42", "web", "volumes", "projection.bin"));
      write(join(subjectA, "..", "modalities", "T1", "prepared.nii.gz"));
    },
  });
  const marker = join(subjectA, ".gamebrain-running.json");
  const core = join(subjectA, "registration_manifest.json");
  const native = join(subjectA, "native-web", "manifest.json");
  const status = () => call("GET", "/api/allen-registration/status").then(({ body }) => body);
  const start = () => call("POST", "/api/allen-registration/start");
  const staleMap = "/api/connectivity/native-viewer/volumes/projection.bin?experiment=42";
  assert.equal((await status()).status, "failed");
  assert.deepEqual((await status()).nativeRegionIds, []);
  assert.ok(existsSync(marker));
  assert.equal((await call("GET", "/api/import/status")).body.hasViewerAssets, true);
  assert.equal((await call("GET", "/api/modalities/T1/statistics/7")).code, 409);
  assert.equal((await call("GET", "/api/allen-registration/viewer/detailed-regions/7.glb")).code, 404);
  assert.equal((await call("GET", "/api/connectivity/status")).body.hasNativeViewerAssets, false);
  assert.equal((await call("GET", staleMap)).code, 404);
  assert.notEqual((await call("POST", "/api/connectivity/native/start")).code, 202);
  assert.equal(children.length, 0);
  assert.equal((await start()).code, 202);
  assert.ok(children.at(-1).args.includes("--force"));
  assert.ok(!existsSync(core) && !existsSync(native));
  // Even well-formed files cannot publish a run whose process failed.
  write(core, coreManifest);
  write(native, labelsManifest);
  children.at(-1).emit("close", 1);
  await restart();
  assert.equal((await status()).hasNativeAssets, false);
  assert.equal((await start()).code, 202);
  children.at(-1).emit("close", 0);
  assert.equal((await status()).status, "failed");
  assert.ok(existsSync(marker));
  assert.equal((await start()).code, 202);
  write(core, coreManifest);
  write(native, { ...labelsManifest, available_regions: [42] });
  children.at(-1).emit("close", 0);
  assert.ok(!existsSync(marker));
  await restart();
  assert.equal((await status()).status, "completed");
  assert.deepEqual((await status()).nativeRegionIds, [42]);
  assert.equal((await call("GET", staleMap)).code, 404);
  assert.ok(!existsSync(join(subjectA, "native-web", "detailed-regions", "7.glb")));
  assert.equal((await call("GET", "/api/connectivity/status")).body.hasViewerAssets, true);
});

test("retrying an interrupted labels-only export preserves the completed transform", async (t) => {
  const { write, subjectA, call, children } = await subjectFixture(t, { beforeStart({ write, subjectA, registration }) {
    write(join(subjectA, ".gamebrain-running.json"), { mode: "native-labels" });
    write(join(registration, "src", "export_native_labels_web.py"));
  } });
  const response = await call("POST", "/api/allen-registration/start");
  assert.equal(response.code, 202);
  assert.ok(children[0].args[0].endsWith("export_native_labels_web.py"));
  assert.ok(existsSync(join(subjectA, "registration_manifest.json")));
  write(join(subjectA, "native-web", "manifest.json"), labelsManifest);
  children[0].emit("close", 0);
  assert.equal((await call("GET", "/api/allen-registration/status")).body.hasNativeAssets, true);
});

test("malformed and stopped exports release files without starting Python", async (t) => {
  const { write, subjectA, call, request, children } = await subjectFixture(t);
  const directory = join(subjectA, "..", "modalities", "T1");
  write(join(directory, "manifest.json"), { name: "T1" });
  write(join(directory, "prepared.nii.gz"));
  const url = "/api/modalities/T1/export-values";
  const invalid = request("POST", url, true);
  invalid.stream.end("invalid");
  assert.equal((await invalid.response).code, 400);
  const pending = request("POST", url, true);
  assert.equal((await call("DELETE", "/api/tasks/cancel")).code, 200);
  assert.equal((await pending.response).code, 409);
  pending.stream.end();
  assert.equal(children.length, 0);
  assert.equal((await call("DELETE", "/api/session")).code, 200);
  assert.ok(!existsSync(directory));
});

test("full session reset removes dissection assets and uploaded copies but preserves original mesh sources", async (t) => {
  const { call, request, registration, write, restart } = await subjectFixture(t);
  const mesh = join(dirname(registration), "Mesh");
  for (const directory of ["prepared/pilot", "imports/prepared/stages/08"]) {
    write(join(mesh, directory, "manifest.json"), { version: 2, stage: directory.includes("pilot") ? "01" : "08",
      bytes: 3, bounds: [[0, 0, 0], [1, 1, 1]], triangles: 1 });
    writeFileSync(join(mesh, directory, "model.glb"), "glb");
    write(join(mesh, directory, "preview/manifest.json"));
    write(join(mesh, directory, "closure.json"));
    write(join(mesh, directory, "boundary.json"));
  }
  write(join(mesh, "imports/jobs/previous/source/upload.obj"));
  const originals = ["original.obj", "original.mtl", "original.jpg"];
  for (const name of originals) write(join(mesh, name), { original: name });
  assert.ok((await call("GET", "/api/dissection/stages")).body.series);
  assert.equal((await call("DELETE", "/api/session")).code, 200);
  for (const path of ["prepared/pilot", "imports/prepared", "imports/jobs"]) assert.equal(existsSync(join(mesh, path)), false);
  for (const name of originals) assert.equal(readFileSync(join(mesh, name), "utf8"), JSON.stringify({ original: name }));
  assert.equal((await call("GET", "/api/dissection/stages")).body.series, null);
  const status = (await call("GET", "/api/dissection/import/status")).body;
  assert.equal(status.status, "idle");
  assert.deepEqual(status.existingStages, []);
  await restart();
  assert.equal((await call("GET", "/api/dissection/stages")).body.series, null);
  const next = request("POST", "/api/dissection/import/begin", true);
  next.stream.end(JSON.stringify({ stage: "08", files: [{ name: "surface.glb", size: 3 }] }));
  assert.equal((await next.response).code, 201);
  await call("DELETE", "/api/tasks/cancel");
});

test("full session reset cannot remove files during a dissection upload", async (t) => {
  const { call, request, registration, write } = await subjectFixture(t);
  const original = join(dirname(registration), "Mesh/prepared/pilot/model.glb");
  write(original, { retained: true });
  const begin = request("POST", "/api/dissection/import/begin", true);
  begin.stream.end(JSON.stringify({ stage: "08", files: [{ name: "surface.glb", size: 3 }] }));
  assert.equal((await begin.response).code, 201);
  assert.equal((await call("DELETE", "/api/session")).code, 409);
  assert.equal(readFileSync(original, "utf8"), JSON.stringify({ retained: true }));
  await call("DELETE", "/api/tasks/cancel");
});

for (const endpoint of ["/api/import/current", "/api/session"]) {
  test(`${endpoint} waits for the native worker and preserves files if it cannot stop`, async (t) => {
    let rejectStop;
    let attempts = 0;
    const { call, subjectA, children } = await subjectFixture(t, { warmWorker: true, stop: async () => {
      if (attempts++ === 0) await new Promise((_done, fail) => { rejectStop = fail; });
    } });
    assert.equal(children.length, 1);
    const removal = call("DELETE", endpoint);
    assert.equal((await call("POST", "/api/import/start")).code, 409);
    assert.equal((await call("DELETE", endpoint)).code, 409);
    assert.ok(existsSync(subjectA));
    rejectStop(new Error("worker still running"));
    assert.equal((await removal).code, 500);
    assert.ok(existsSync(subjectA));
    assert.equal((await call("DELETE", endpoint)).code, 200);
    assert.equal(attempts, 2);
    assert.ok(!existsSync(subjectA));
  });
}

test("a generic NIfTI import skips extraction without changing the existing reference on failure", async (t) => {
  const { request, children, call, subjectA } = await subjectFixture(t);
  const previous = readFileSync(join(subjectA, "../web/manifest.json"), "utf8");
  const upload = request("POST", "/api/import/start", true, { "content-length": "4", "x-import-mode": "image" });
  upload.stream.end("fake");
  assert.equal((await upload.response).code, 202);
  assert.ok(children.at(-1).args.includes("--skip-extraction"));
  children.at(-1).emit("close", 1);
  assert.equal((await call("GET", "/api/import/status")).body.hasViewerAssets, true);
  assert.equal(readFileSync(join(subjectA, "../web/manifest.json"), "utf8"), previous);
});

test("late brain-mask publication is atomic, keeps the reference and rejects duplicate masks", async (t) => {
  const { request, children, call, subjectA, write } = await subjectFixture(t, { beforeStart({ write, subjectA }) {
    write(join(subjectA, "../web/manifest.json"), { mask_available: false, reference_kind: "image" });
    write(join(subjectA, "../input.nii"), { quantitative: "unchanged" });
  } });
  const manifest = join(subjectA, "../web/manifest.json"), original = readFileSync(manifest, "utf8");
  assert.equal((await call("POST", "/api/allen-registration/start")).code, 409);
  const begin = () => {
    const upload = request("POST", "/api/import/brain-mask", true, { "content-length": "4", "x-file-name": "T2.nii", "x-modality-alignment": "reference-aligned" });
    upload.stream.end("fake"); return upload;
  };
  const waitChild = async (count) => {
    for (let i = 0; i < 100 && children.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(children.length, count); return children.at(-1);
  };
  const failed = begin(), first = await waitChild(1);
  first.stderr.write("synthetic extraction failed"); first.emit("close", 1);
  assert.equal((await failed.response).code, 422);
  assert.equal(readFileSync(manifest, "utf8"), original);
  const good = begin(), child = await waitChild(2);
  assert.ok(child.args[0].endsWith("prepare_reference_mask.py"));
  const bundle = child.args[child.args.indexOf("--output") + 1];
  for (const file of ["brain_mask.nii.gz", "brain_extracted.nii.gz", "brain-mask.uint8"]) write(join(bundle, file));
  write(join(bundle, "web/subject.glb"), { mesh: "masked" });
  write(join(bundle, "anatomical-modality/manifest.json"), { name: "T2", source_file: "T2.nii" });
  child.emit("close", 0);
  const result = await good.response;
  assert.equal(result.code, 200);
  assert.equal(result.body.image.viewerManifest.mask_available, true);
  assert.equal(result.body.image.viewerManifest.mask_source, "T2.nii");
  assert.deepEqual(JSON.parse(readFileSync(join(subjectA, "../input.nii"), "utf8")), { quantitative: "unchanged" });
  const asset = await call("GET", "/api/import/viewer/subject.glb");
  assert.deepEqual(asset.body, { mesh: "masked" });
  assert.equal((await call("POST", "/api/import/brain-mask")).code, 409);
});
