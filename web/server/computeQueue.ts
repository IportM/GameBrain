import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from "node:child_process";
import { basename } from "node:path";
import { createTaskSupervisor, terminateTree } from "./taskSupervisor";
import type { createDiskGuard, resourceLimits } from "./resourceLimits";

type Entry = { owner: string; start: (release: () => void) => void; update: (position: number) => void };
export function createComputeQueue(slots = 1, waitingPerSession = 2) {
  const waiting: Entry[] = [], running = new Set<Entry>();
  let stopped = false;
  const notify = () => waiting.forEach((entry, index) => entry.update(index + 1));
  const pump = () => {
    if (stopped) return;
    while (running.size < slots && waiting.length) {
      const entry = waiting.shift()!;
      running.add(entry);
      let released = false;
      const release = () => { if (!released) { released = true; running.delete(entry); queueMicrotask(pump); } };
      try { entry.start(release); } catch { release(); }
    }
    notify();
  };
  return {
    enqueue(owner: string, start: Entry["start"], update: Entry["update"]) {
      if (stopped) throw new Error("The compute queue is stopping.");
      if (waiting.filter((entry) => entry.owner === owner).length >= waitingPerSession) throw new Error("This session's compute queue is full. Wait for a task to finish or cancel a waiting task.");
      const entry = { owner, start, update }; waiting.push(entry);
      queueMicrotask(() => { notify(); pump(); });
      return () => { const index = waiting.indexOf(entry); if (index >= 0) { waiting.splice(index, 1); notify(); } };
    },
    status(owner: string) { return { running: [...running].filter((entry) => entry.owner === owner).length, waiting: waiting.filter((entry) => entry.owner === owner).length, positions: waiting.flatMap((entry, i) => entry.owner === owner ? [i + 1] : []) }; },
    close() { stopped = true; },
  };
}

export function createQueuedTaskSupervisor(queue: ReturnType<typeof createComputeQueue>, owner: string,
  disk: ReturnType<typeof createDiskGuard>, limits: ReturnType<typeof resourceLimits>,
  launch: typeof spawn = spawn, terminate = terminateTree) {
  const stops = new Map<ChildProcessWithoutNullStreams, () => Promise<void>>();
  const scheduledSpawn = (command: string, args: string[], options: SpawnOptionsWithoutStdio) => {
    // This persistent picker answers interactive region queries, not batch computations.
    if (basename(args[0] ?? "") === "native_region_worker.py") return launch(command, args, { ...options, env: { ...process.env, ...options.env,
      ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS: "1", OMP_NUM_THREADS: "1", OPENBLAS_NUM_THREADS: "1", MKL_NUM_THREADS: "1" } });
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
      pid: undefined as number | undefined, exitCode: null as number | null, signalCode: null as NodeJS.Signals | null, killed: false,
      kill: () => { void stop().catch((error) => child.stderr.write(String(error))); return true; },
    });
    const proxy = child as unknown as ChildProcessWithoutNullStreams;
    let actual: ChildProcessWithoutNullStreams | null = null, done = false;
    let monitor: ReturnType<typeof setInterval> | undefined;
    const finish = (code: number | null, signal: NodeJS.Signals | null, release?: () => void) => {
      if (done) return;
      done = true; clearInterval(monitor); stops.delete(proxy);
      child.exitCode = code; child.signalCode = signal;
      child.stdout.end(); child.stderr.end(); child.stdin.destroy();
      try { child.emit("close", code, signal); } finally { release?.(); }
    };
    const emitError = (error: unknown) => child.emit("error", error instanceof Error ? error : new Error(String(error)));
    let cancelWaiting = () => {};
    try { cancelWaiting = queue.enqueue(owner, (release) => {
      try {
        disk.check();
        actual = launch(command, args, { ...options, env: { ...process.env, ...options.env,
          ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS: String(limits.threads), OMP_NUM_THREADS: String(limits.threads),
          OPENBLAS_NUM_THREADS: String(limits.threads), MKL_NUM_THREADS: String(limits.threads) } }) as ChildProcessWithoutNullStreams;
        child.pid = actual.pid;
        child.stdin.pipe(actual.stdin); actual.stdout.pipe(child.stdout); actual.stderr.pipe(child.stderr);
        actual.once("spawn", () => child.emit("spawn"));
        actual.once("error", emitError);
        actual.once("close", (code, signal) => finish(code, signal, release));
        let stoppingForDisk = false;
        monitor = setInterval(() => {
          if (stoppingForDisk) return;
          try { disk.check(); } catch (error) {
            stoppingForDisk = true;
            child.stderr.write(`[ERROR] ${error instanceof Error ? error.message : "Disk space check failed."}\n`);
            void stop().catch((failure) => { stoppingForDisk = false; child.stderr.write(String(failure)); });
          }
        }, 1000);
        monitor.unref();
      } catch (error) { try { emitError(error); } finally { finish(1, null, release); } }
    }, (position) => {
      if (!done && !actual) child.emit("gamebrain-queue", position);
    }); } catch (error) {
      queueMicrotask(() => { try { emitError(error); } finally { finish(1, null); } });
    }
    async function stop() {
      if (done) return;
      child.killed = true;
      if (actual) await terminate(actual);
      else { cancelWaiting(); finish(null, "SIGTERM"); }
    }
    stops.set(proxy, stop);
    return proxy;
  };
  const supervisor = createTaskSupervisor(scheduledSpawn as typeof spawn, async (child) => {
    const stop = stops.get(child); if (stop) await stop(); else await terminate(child);
  });
  supervisor.queueStatus = () => queue.status(owner);
  return supervisor;
}
