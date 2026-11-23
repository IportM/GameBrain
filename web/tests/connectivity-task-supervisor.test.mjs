import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { createTaskSupervisor } from "../server/taskSupervisor.ts";

const fakeChild = () => Object.assign(new EventEmitter(), { pid: 42, exitCode: null, signalCode: null });

test("stop cancels uploads and all tracked scientific processes without allowing new starts", async () => {
  const launched = [], stopped = [];
  const supervisor = createTaskSupervisor((_command, _args, options) => {
    const child = fakeChild(); launched.push({ child, options }); return child;
  }, async (child) => { stopped.push(child); child.signalCode = "SIGKILL"; child.emit("close", null); });
  supervisor.spawn("python", ["import.py"], {});
  const worker = supervisor.spawn("python", ["worker.py"], {});
  assert.equal(supervisor.active(worker), true);
  let uploadStopped = false;
  const remove = supervisor.trackUpload(() => { uploadStopped = true; remove(); });
  const stopping = supervisor.stopAll();
  assert.equal(supervisor.stopAll(), stopping);
  assert.equal(supervisor.stopping, true);
  assert.throws(() => supervisor.spawn("python", ["new.py"], {}), /being stopped/);
  await stopping;
  assert.equal(uploadStopped, true);
  assert.equal(stopped.length, 2);
  assert.equal(supervisor.active(), false);
  assert.equal(supervisor.stopping, false);
  assert.equal(launched[0].options.detached, process.platform !== "win32");
  supervisor.spawn("python", ["retry.py"], {});
  assert.equal(supervisor.active(), true);
});

test("idle region worker is excluded from busy status and stop errors remain visible", async () => {
  const supervisor = createTaskSupervisor(() => fakeChild(), async () => { throw new Error("OS refused stop"); });
  const worker = supervisor.spawn("python", [], {});
  assert.equal(supervisor.active(worker), false);
  await assert.rejects(supervisor.stopAll(), /OS refused stop/);
  assert.equal(supervisor.stopping, false);
  assert.equal(supervisor.active(), true);
});

test("a failed stop does not unlock new starts while other process trees are still stopping", async () => {
  const children = [];
  let release;
  const supervisor = createTaskSupervisor(() => { const child = fakeChild(); children.push(child); return child; },
    async (child) => {
      if (child === children[0]) throw new Error("First stop failed");
      await new Promise((resolve) => { release = resolve; });
      child.signalCode = "SIGKILL"; child.emit("close", null);
    });
  supervisor.spawn("python", [], {}); supervisor.spawn("python", [], {});
  const stopping = supervisor.stopAll();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(supervisor.stopping, true);
  release();
  await assert.rejects(stopping, /First stop failed/);
  assert.equal(supervisor.stopping, false);
});
