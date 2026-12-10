import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { compiledModule } from "./render-module.mjs";
const { createComputeQueue, createQueuedTaskSupervisor } = await import(compiledModule(new URL("../server/computeQueue.ts", import.meta.url)));
const { createDiskGuard, resourceLimits } = await import(compiledModule(new URL("../server/resourceLimits.ts", import.meta.url)));
const tick = () => new Promise((done) => setImmediate(done));

function fixture(t) {
  const queue = createComputeQueue(1, 2), launches = [], stopped = [];
  let free = 100_000;
  const disk = createDiskGuard("unused", 1000, () => free);
  const limits = { concurrent: 1, waitingPerSession: 2, threads: 8, minFreeBytes: 1000 };
  const launch = (command, args, options) => {
    const child = Object.assign(new EventEmitter(), { pid: launches.length + 100, exitCode: null, signalCode: null,
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    launches.push({ command, args, options, child });
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
  const finish = (child, code = 0, signal = null) => {
    child.exitCode = code; child.signalCode = signal;
    child.stdout.end(); child.stderr.end(); child.emit("close", code, signal);
  };
  const terminate = async (child) => { stopped.push(child); finish(child, null, "SIGKILL"); };
  const a = createQueuedTaskSupervisor(queue, "A", disk, limits, launch, terminate);
  const b = createQueuedTaskSupervisor(queue, "B", disk, limits, launch, terminate);
  t.after(async () => { queue.close(); await a.stopAll(); await b.stopAll(); });
  const start = (supervisor, name) => {
    const child = supervisor.spawn("python", [name], {});
    child.stdout.resume(); child.stderr.resume(); child.on("error", () => {});
    return child;
  };
  return { queue, a, b, launches, stopped, finish, start, lowDisk() { free = 999; } };
}

test("heavy jobs are FIFO across sessions, with a bounded per-session waiting list", async (t) => {
  const f = fixture(t);
  f.start(f.a, "first.py"); await tick();
  const second = f.start(f.b, "second.py");
  f.start(f.a, "third.py"); f.start(f.a, "fourth.py");
  const overflow = f.start(f.a, "overflow.py");
  let overflowError; overflow.once("error", (error) => { overflowError = error; });
  await tick();
  assert.match(overflowError.message, /queue is full/);
  assert.equal(f.launches.length, 1);
  assert.deepEqual(f.b.queueStatus(), { running: 0, waiting: 1, positions: [1] });
  assert.deepEqual(f.a.queueStatus(), { running: 1, waiting: 2, positions: [2, 3] });
  let spawned = false; second.once("spawn", () => { spawned = true; });
  assert.equal(spawned, false);
  f.finish(f.launches[0].child); await tick();
  assert.equal(spawned, true);
  assert.equal(f.launches[1].args[0], "second.py");
  assert.equal(f.launches[1].options.env.ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS, "8");
  assert.equal(f.launches[1].options.env.OMP_NUM_THREADS, "8");
});

test("cancelling a waiting task never launches Python or stops another session", async (t) => {
  const f = fixture(t);
  f.start(f.a, "first.py"); await tick();
  const waiting = f.start(f.b, "waiting.py");
  let code; waiting.once("close", (value) => { code = value; });
  await f.b.stopAll(); await tick();
  assert.equal(code, null);
  assert.equal(f.stopped.length, 0);
  assert.equal(f.launches.length, 1);
  assert.equal(f.a.active(), true); assert.equal(f.b.active(), false);
  f.finish(f.launches[0].child); await tick();
  assert.equal(f.launches.length, 1);
});

test("Stop releases the running process only after its tree closes, then admits the next session", async (t) => {
  const f = fixture(t);
  f.start(f.a, "first.py"); await tick(); f.start(f.b, "next.py");
  await f.a.stopAll(); await tick();
  assert.equal(f.stopped.length, 1);
  assert.equal(f.launches[1].args[0], "next.py");
  assert.equal(f.b.active(), true);
});

test("launch failures and low disk at dequeue release the slot and report failure", async (t) => {
  const f = fixture(t);
  f.start(f.a, "first.py"); await tick();
  const waiting = f.start(f.b, "next.py");
  let error, code; waiting.on("error", (e) => { error = e; }); waiting.once("close", (c) => { code = c; });
  f.lowDisk(); f.finish(f.launches[0].child); await tick();
  assert.match(error.message, /disk space/); assert.equal(code, 1);
  assert.equal(f.launches.length, 1);
  assert.deepEqual(f.b.queueStatus(), { running: 0, waiting: 0, positions: [] });
});

test("interactive region workers bypass the batch queue with one thread", async (t) => {
  const f = fixture(t);
  f.start(f.a, "first.py"); await tick();
  f.start(f.b, "native_region_worker.py"); await tick();
  assert.equal(f.launches.length, 2);
  assert.equal(f.launches[1].options.env.ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS, "1");
  assert.deepEqual(f.b.queueStatus(), { running: 0, waiting: 0, positions: [] });
});

test("a failed OS termination does not free the compute slot", async (t) => {
  const queue = createComputeQueue(); let running;
  const launch = () => (running = Object.assign(new EventEmitter(), { pid: 42, exitCode: null, signalCode: null, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() }));
  const supervisor = createQueuedTaskSupervisor(queue, "A", { check() {} }, { threads: 1 }, launch, async () => { throw new Error("OS refused"); });
  const proxy = supervisor.spawn("python", ["first.py"], {}); proxy.stdout.resume();
  await tick();
  await assert.rejects(supervisor.stopAll(), /OS refused/);
  assert.equal(queue.status("A").running, 1);
  queue.close(); running.emit("close", 1, null);
});

test("disk checks during a running job stop its tree and preserve an explicit diagnostic", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = fixture(t), child = f.start(f.a, "first.py");
  let log = ""; child.stderr.on("data", (value) => { log += value; });
  await tick(); f.lowDisk(); t.mock.timers.tick(1001); await tick();
  assert.equal(f.stopped.length, 1); assert.match(log, /free disk space/);
});

test("test-machine defaults and deployment overrides are explicit and validated", () => {
  const GiB = 1024 ** 3;
  assert.deepEqual(resourceLimits({}, 32 * GiB, 16), { concurrent: 1, waitingPerSession: 2, minFreeBytes: 20 * GiB, threads: 8 });
  assert.equal(resourceLimits({}, 8 * GiB, 2).threads, 1);
  assert.equal(resourceLimits({ GAMEBRAIN_COMPUTE_SLOTS: "2", GAMEBRAIN_MIN_FREE_GIB: "30" }).concurrent, 2);
  assert.throws(() => resourceLimits({ GAMEBRAIN_COMPUTE_SLOTS: "0" }), /GAMEBRAIN_COMPUTE_SLOTS/);
});
