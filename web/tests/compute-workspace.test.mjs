import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runnerImport } from "vite";
const { module: { createWorkspaceApi } } = await runnerImport(fileURLToPath(new URL("../server/plugin.ts", import.meta.url)), { configFile: false });
const { module: { createComputeQueue, createQueuedTaskSupervisor } } = await runnerImport(fileURLToPath(new URL("../server/computeQueue.ts", import.meta.url)), { configFile: false });
const { module: { createDiskGuard } } = await runnerImport(fileURLToPath(new URL("../server/resourceLimits.ts", import.meta.url)), { configFile: false });
const tick = () => new Promise((done) => setImmediate(done));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-queued-api-"));
  mkdirSync(join(root, "registration/src"), { recursive: true });
  writeFileSync(join(root, "registration/src/prepare_connectivity_experiment.py"), "synthetic placeholder; never executed");
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Offline synthetic test"); });
  const queue = createComputeQueue(), launched = [], apis = [];
  let free = 100_000;
  const disk = createDiskGuard(root, 1000, () => free);
  const launch = () => {
    const child = Object.assign(new EventEmitter(), { pid: 123, exitCode: null, signalCode: null, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    launched.push(child); queueMicrotask(() => child.emit("spawn")); return child;
  };
  const terminate = async (child) => { child.signalCode = "SIGKILL"; child.stdout.end(); child.stderr.end(); child.emit("close", null, "SIGKILL"); };
  const environment = { check: async () => environment.getReport(), getReport: () => ({ status: "ready", selected: { python: process.execPath } }) };
  const api = (owner) => {
    const supervisor = createQueuedTaskSupervisor(queue, owner, disk, { threads: 2 }, launch, terminate);
    const workspace = createWorkspaceApi(root, environment, supervisor, join(root, owner), disk);
    workspace.start();
    apis.push(workspace); return workspace;
  };
  t.after(async () => { queue.close(); await Promise.all(apis.map((entry) => entry.close())); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  return { api, root, queue, launched, lowDisk() { free = 999; } };
}
async function call(api, url, method = "GET", extraHeaders = {}) {
  const request = Object.assign(new PassThrough(), { url, method, headers: extraHeaders });
  const headers = {};
  const result = new Promise((done) => {
    const response = { statusCode: 200, setHeader(key, value) { headers[key] = value; }, end(text) {
      let data; try { data = JSON.parse(text); } catch { data = text; }
      done({ code: this.statusCode, data });
    } };
    api.handle(request, response, () => { response.statusCode = 404; response.end("Missing route"); });
  });
  request.end(); return result;
}

test("queue position reaches existing progress UI; Stop cancels only this visitor's pending experiment", async (t) => {
  const f = fixture(t), a = f.api("A"), b = f.api("B");
  assert.equal((await call(a, "/api/connectivity/start", "POST", { "x-experiment-id": "42" })).code, 202);
  await tick();
  assert.equal((await call(b, "/api/connectivity/start", "POST", { "x-experiment-id": "43" })).code, 202);
  await tick();
  assert.equal(f.launched.length, 1);
  assert.match((await call(b, "/api/connectivity/status")).data.progress.label, /Waiting.*position 1/);
  assert.equal((await call(b, "/api/tasks/status")).data.queue.waiting, 1);
  await call(b, "/api/tasks/cancel", "DELETE"); await tick();
  assert.equal(f.launched.length, 1);
  assert.equal(f.launched[0].signalCode, null);
  assert.equal((await call(a, "/api/connectivity/status")).data.status, "running");
});

test("waiting time does not consume an experiment's execution timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t); let release;
  f.queue.enqueue("blocker", (done) => { release = done; }, () => {}); await tick();
  const api = f.api("B");
  await call(api, "/api/connectivity/start", "POST", { "x-experiment-id": "43" }); await tick();
  t.mock.timers.tick(31 * 60_000); await tick();
  assert.equal((await call(api, "/api/connectivity/status")).data.status, "running");
  assert.equal(f.launched.length, 0);
  release(); await tick();
  assert.equal(f.launched.length, 1);
  t.mock.timers.tick(4 * 60_000); await tick();
  assert.equal((await call(api, "/api/connectivity/status")).data.status, "running");
});

test("low disk rejects incoming files before creating an import, while reads and delete-all work", async (t) => {
  const f = fixture(t), api = f.api("A"); f.lowDisk();
  const result = await call(api, "/api/import/start", "POST", { "x-file-name": "synthetic.nii", "content-length": "200" });
  assert.equal(result.code, 507); assert.match(result.data.message, /disk space/);
  assert.equal(existsSync(join(f.root, "A/registration/imports")), false);
  assert.equal((await call(api, "/api/spaces")).code, 200);
  assert.equal((await call(api, "/api/session", "DELETE")).code, 200);
  assert.equal(f.launched.length, 0);
});
