import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { PassThrough, Writable } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { compiledModule } from "./render-module.mjs";
import { experiment } from "./helpers/connectivity-fixture.mjs";

const { createBrowserSessions } = await import(compiledModule(new URL("../server/browserSessions.ts", import.meta.url)));
const { module: { createWorkspaceApi } } = await runnerImport(fileURLToPath(new URL("../server/plugin.ts", import.meta.url)), { configFile: false });
const write = (path, data) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, typeof data === "object" ? JSON.stringify(data) : data); };
const rootFor = (root, cookie) => join(root, "registration/sessions", createHash("sha256").update(cookie.split("=")[1]).digest("hex"));

async function call(manager, url = "/api/spaces", { cookie, method = "GET", body = "", headers = {} } = {}) {
  const request = Object.assign(new PassThrough(), { url, method, headers: { host: "localhost", ...(cookie ? { cookie } : {}), ...headers }, socket: {} });
  const chunks = [], values = new Map();
  const response = Object.assign(new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } }), {
    statusCode: 200, headersSent: false,
    setHeader(name, value) { values.set(name.toLowerCase(), value); },
  });
  const ended = new Promise((done, fail) => { response.once("finish", done); response.once("error", fail); });
  request.end(body);
  await manager.handle(request, response, () => { response.statusCode = 404; response.end("Missing route"); });
  await ended;
  const text = Buffer.concat(chunks).toString();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { code: response.statusCode, data, text, headers: values, cookie: values.get("set-cookie")?.split(";")[0] ?? cookie };
}

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-browser-sessions-"));
  let manager;
  const supervisors = new Map();
  const environment = { check: async () => ({ status: "ready", selected: { python: process.execPath } }), getReport: () => ({ status: "ready", selected: { python: process.execPath } }) };
  const restart = async () => {
    if (manager) await manager.close();
    manager = createBrowserSessions(root, (directory) => {
      const state = { running: false, stops: 0 };
      supervisors.set(directory, state);
      const tasks = { get stopping() { return false; }, active: () => state.running,
        stop: async () => {}, stopAll: async () => { state.running = false; state.stops++; },
        trackUpload: () => () => {}, spawn() { throw new Error("Synthetic tests must never launch Python."); } };
      return createWorkspaceApi(root, environment, tasks, directory);
    }, options);
    return manager;
  };
  t.after(async () => { await manager?.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  return { root, supervisors, restart };
}

function seed(root, name) {
  write(join(root, `registration/imports/${name}/web/manifest.json`), { shape: [2, 2, 2], import_mode: "native", native: { image_kind: "scalar" } });
  write(join(root, `registration/imports/${name}/web/native-volume.bin`), name);
  write(join(root, "Mesh/imports/prepared/pilot/model.glb"), name);
  write(join(root, "Mesh/imports/prepared/pilot/manifest.json"), { version: 2, stage: "01", bytes: name.length, bounds: [[0, 0, 0], [1, 1, 1]] });
}

test("two browsers recover only their own files after restart; legacy data is never adopted", async (t) => {
  const f = fixture(t);
  seed(f.root, "legacy");
  let manager = await f.restart();
  const [a, b] = await Promise.all([call(manager), call(manager)]);
  assert.notEqual(a.cookie, b.cookie);
  assert.deepEqual(a.data.spaces, []);
  assert.deepEqual(b.data.spaces, []);
  assert.match(a.headers.get("set-cookie"), /HttpOnly; SameSite=Strict; Max-Age=31536000/);
  assert.equal(a.headers.get("vary"), "Cookie");
  assert.match(a.headers.get("cache-control"), /no-store/);
  const ar = rootFor(f.root, a.cookie), br = rootFor(f.root, b.cookie);
  assert.ok(!ar.includes(a.cookie.split("=")[1]));
  seed(ar, "A"); seed(br, "B");
  experiment(join(ar, "registration/connectivity"), 42, 25, 50, 3);
  experiment(join(br, "registration/connectivity"), 43, 25, 50, 3);
  manager = await f.restart();
  assert.deepEqual((await call(manager, "/api/spaces", { cookie: a.cookie })).data.spaces.map(({ id }) => id), ["A"]);
  assert.deepEqual((await call(manager, "/api/spaces", { cookie: b.cookie })).data.spaces.map(({ id }) => id), ["B"]);
  const asset = "/api/import/viewer/native-volume.bin";
  assert.equal((await call(manager, asset, { cookie: a.cookie })).text, "A");
  assert.equal((await call(manager, asset, { cookie: b.cookie })).text, "B");
  assert.equal((await call(manager, asset + "?space=A", { cookie: b.cookie })).code, 409);
  assert.equal((await call(manager, "/api/spaces/A/activate", { cookie: b.cookie, method: "POST" })).code, 404);
  assert.deepEqual((await call(manager, "/api/connectivity/library", { cookie: a.cookie })).data.results.map(({ id }) => id), [42]);
  assert.deepEqual((await call(manager, "/api/connectivity/library", { cookie: b.cookie })).data.results.map(({ id }) => id), [43]);
  assert.equal((await call(manager, "/api/connectivity/viewer/volumes/projection.bin?experiment=42", { cookie: b.cookie })).code, 404);
  assert.equal((await call(manager, "/api/dissection/imported/stages/01/model.glb", { cookie: a.cookie })).text, "A");
  assert.equal((await call(manager, "/api/dissection/imported/stages/01/model.glb", { cookie: b.cookie })).text, "B");
  assert.equal((await call(manager, "/api/dissection/stages", { cookie: a.cookie })).data.series.stages.length, 1);
  assert.equal(readFileSync(join(f.root, "registration/imports/legacy/web/native-volume.bin"), "utf8"), "legacy");
});

test("cancel and delete-all affect only the caller, even while the other browser is busy", async (t) => {
  const f = fixture(t);
  let manager = await f.restart();
  const a = await call(manager), b = await call(manager);
  const ar = rootFor(f.root, a.cookie), br = rootFor(f.root, b.cookie);
  seed(ar, "A"); seed(br, "B");
  manager = await f.restart();
  await call(manager, "/api/spaces", { cookie: a.cookie }); await call(manager, "/api/spaces", { cookie: b.cookie });
  const at = f.supervisors.get(ar), bt = f.supervisors.get(br);
  at.running = true; bt.running = true;
  assert.equal((await call(manager, "/api/tasks/cancel", { cookie: a.cookie, method: "DELETE" })).code, 200);
  assert.equal(at.stops, 1); assert.equal(bt.stops, 0); assert.equal(bt.running, true);
  assert.equal((await call(manager, "/api/session", { cookie: a.cookie, method: "DELETE" })).code, 200);
  assert.deepEqual((await call(manager, "/api/spaces", { cookie: a.cookie })).data.spaces, []);
  assert.equal(existsSync(join(ar, "Mesh/imports/prepared/pilot/model.glb")), false);
  assert.equal((await call(manager, "/api/import/viewer/native-volume.bin", { cookie: b.cookie })).text, "B");
  assert.equal((await call(manager, "/api/tasks/status", { cookie: b.cookie })).data.running, true);
  assert.equal((await call(manager, "/api/dissection/imported/stages/01/model.glb", { cookie: b.cookie })).text, "B");
});

test("forged, malformed and duplicate cookies cannot select another workspace or mutate data", async (t) => {
  const f = fixture(t), manager = await f.restart();
  const a = await call(manager);
  for (const cookie of [undefined, "gamebrain-session=../../legacy", "gamebrain-session=" + "a".repeat(64), `${a.cookie}; ${a.cookie}`]) {
    assert.equal((await call(manager, "/api/session", { cookie, method: "DELETE" })).code, 403);
  }
  const stranger = await call(manager, "/api/spaces", { cookie: "gamebrain-session=" + "a".repeat(64) });
  assert.notEqual(stranger.cookie, a.cookie);
  assert.deepEqual(stranger.data.spaces, []);
});

test("reference specimens are shared for reading, never changed by a visitor's closure job", async (t) => {
  const f = fixture(t);
  const reference = join(f.root, "Bradipho/prepared/spc-01/pilot");
  write(join(reference, "model.glb"), "reference");
  write(join(reference, "manifest.json"), { version: 2, stage: "01", specimen: "bradipho-01", bradipho_preparation: 1, bytes: 9, bounds: [[0, 0, 0], [1, 1, 1]] });
  const manager = await f.restart();
  const a = await call(manager), b = await call(manager);
  for (const { cookie } of [a, b]) {
    assert.equal((await call(manager, "/api/dissection/specimens", { cookie })).data.specimens[0].id, "bradipho-01");
    const result = await call(manager, "/api/dissection/import/closure", { cookie, method: "POST", body: JSON.stringify({ specimen: "bradipho-01", epochs: [{ stage: "01" }] }) });
    assert.match(result.text, /read-only/);
    await call(manager, "/api/session", { cookie, method: "DELETE" });
  }
  assert.equal(readFileSync(join(reference, "model.glb"), "utf8"), "reference");
});

test("idle workspaces release runtime memory but keep their cookie and files; busy sessions are retained", async (t) => {
  let clock = 0;
  const f = fixture(t, { now: () => clock, idleMs: 100, maxActive: 2 });
  const manager = await f.restart();
  const a = await call(manager), b = await call(manager);
  const ar = rootFor(f.root, a.cookie), br = rootFor(f.root, b.cookie);
  seed(ar, "A"); f.supervisors.get(br).running = true;
  assert.equal((await call(manager)).code, 503);
  clock = 200; await manager.sweep();
  assert.equal(f.supervisors.get(ar).stops, 1);
  assert.equal(f.supervisors.get(br).stops, 0);
  assert.equal((await call(manager, "/api/spaces", { cookie: a.cookie })).data.spaces[0].id, "A");
  assert.equal((await call(manager, "/api/spaces", { cookie: a.cookie })).headers.has("set-cookie"), false);
});

test("a linked session storage root is refused rather than exposing another folder", async (t) => {
  const f = fixture(t), outside = mkdtempSync(join(tmpdir(), "gamebrain-outside-"));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  mkdirSync(join(f.root, "registration"));
  try { symlinkSync(outside, join(f.root, "registration/sessions"), process.platform === "win32" ? "junction" : "dir"); }
  catch (error) { if (["EPERM", "EACCES"].includes(error.code)) { t.skip("Link creation is not permitted."); return; } throw error; }
  assert.equal((await call(await f.restart())).code, 500);
});
