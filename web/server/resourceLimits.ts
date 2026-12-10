import { availableParallelism, totalmem } from "node:os";
import { statfsSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import type { WriteStream } from "node:fs";

const GiB = 1024 ** 3;
function integer(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number) {
  if (env[name] === undefined) return fallback;
  const value = Number(env[name]);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  return value;
}
export function resourceLimits(env = process.env, memory = totalmem(), cpus = availableParallelism()) {
  return {
    concurrent: integer(env, "GAMEBRAIN_COMPUTE_SLOTS", 1, 1, 8),
    waitingPerSession: integer(env, "GAMEBRAIN_WAITING_PER_SESSION", 2, 1, 8),
    minFreeBytes: integer(env, "GAMEBRAIN_MIN_FREE_GIB", memory >= 24 * GiB ? 20 : 10, 2, 1024) * GiB,
    threads: integer(env, "GAMEBRAIN_JOB_THREADS", Math.min(8, Math.max(1, Math.floor(cpus / 2))), 1, 64),
  };
}

// Reservations cover simultaneous declared uploads; expanded results are checked separately.
export function createDiskGuard(root: string, minFreeBytes: number, available = () => {
  const disk = statfsSync(root, { bigint: true });
  return Number(disk.bavail * disk.bsize);
}) {
  let reserved = 0;
  const check = (extra = 0) => {
    if (!Number.isSafeInteger(extra) || extra < 0) throw new Error("Invalid requested disk reservation.");
    const free = available();
    if (!Number.isFinite(free) || free < 0) throw new Error("Could not check free disk space. New writes are paused.");
    if (free - reserved - extra < minFreeBytes) throw new Error(`Not enough free disk space. Keep at least ${Math.ceil(minFreeBytes / GiB)} GiB free on the server. Remove unused data or contact its administrator.`);
  };
  const reserve = (bytes: number) => {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error("Invalid upload size.");
    check(bytes); reserved += bytes;
    let remaining = bytes, released = false;
    return {
      consume(count: number) { if (!released) { const used = Math.min(remaining, count); remaining -= used; reserved -= used; } check(); },
      release() { if (!released) { released = true; reserved -= remaining; remaining = 0; } },
    };
  };
  const watchUpload = (request: IncomingMessage, destination: WriteStream) => {
    const size = request.headers["content-length"] === undefined ? 0 : Number(request.headers["content-length"]);
    const lease = reserve(size);
    let sinceCheck = 0, received = 0, finished = false;
    const fail = (error: unknown) => {
      request.unpipe(destination);
      destination.destroy(error instanceof Error ? error : new Error("Disk space check failed."));
      request.resume();
    };
    const onData = (chunk: Buffer) => {
      received += chunk.length; sinceCheck += chunk.length;
      if (size && received > size) { fail(new Error("Upload exceeds its declared size.")); return; }
      if (sinceCheck < 16 * 1024 ** 2) return;
      try { lease.consume(sinceCheck); sinceCheck = 0; } catch (error) { fail(error); }
    };
    const timer = setInterval(() => { try { lease.consume(sinceCheck); sinceCheck = 0; } catch (error) { fail(error); } }, 1000);
    timer.unref();
    const release = () => {
      if (finished) return;
      finished = true; clearInterval(timer); lease.release(); request.off("data", onData);
    };
    request.on("data", onData);
    destination.once("finish", release); destination.once("close", release);
    return release;
  };
  return { check, reserve, watchUpload };
}
