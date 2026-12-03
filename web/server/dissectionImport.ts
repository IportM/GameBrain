import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Transform } from "node:stream";
import { normalizeMeshStage, validateMeshFiles, type MeshFile, type MeshTimings } from "../src/dissectionImport";
import { dissectionFrame } from "../src/dissectionData";
import { createTaskProgress } from "./taskProgress";
import type { createTaskSupervisor } from "./taskSupervisor";

type State = { id: string | null; status: "idle" | "uploading" | "running" | "completed" | "failed"; message: string; logTail: string[]; stage?: string; timings?: MeshTimings };
export const importedDissectionRoot = (root: string) => resolve(root, "Mesh", "imports", "prepared");
const stageDirectory = (root: string, stage: string) => resolve(root, stage === "01" ? "pilot" : `stages/${stage}`);

export function createDissectionImport(root: string, tasks: ReturnType<typeof createTaskSupervisor>, options: {
  busy: () => boolean; python: () => string;
}) {
  let state: State = { id: null, status: "idle", message: "Choose files to import.", logTail: [] };
  let files: MeshFile[] = [];
  let uploaded = new Set<number>();
  let uploading = false;
  let release: (() => void) | null = null;
  let lease: ReturnType<typeof setTimeout> | null = null;
  let started = 0;
  const persistTimings = () => {
    if (!state.id || !state.timings) return;
    state.timings.total_seconds = Math.max(0, (performance.now() - started) / 1000);
    try {
      const report = resolve(root, "Mesh", "imports", "jobs", state.id, "preparation-timings.json");
      mkdirSync(resolve(report, ".."), { recursive: true });
      writeFileSync(report + ".part", JSON.stringify({ status: state.status, stage: state.stage, ...state.timings }, null, 2));
      renameSync(report + ".part", report);
    } catch { state.logTail = [...state.logTail, "[INFO] Could not save timing report."].slice(-12); }
  };
  const progress = createTaskProgress();
  const busy = () => state.status === "uploading" || state.status === "running";
  const finish = () => { release?.(); release = null; if (lease) clearTimeout(lease); lease = null; };
  const fail = (message: string) => { state = { ...state, status: "failed", message }; persistTimings(); finish(); };
  const payload = () => ({ ...state, existingStages: existingStages(), progress: busy() ? progress.current : null });
  const source = () => resolve(root, "Mesh", "imports", "jobs", state.id!, "source");
  const refreshLease = () => {
    if (lease) clearTimeout(lease);
    lease = setTimeout(() => { if (state.status === "uploading" && !uploading) fail("Upload expired. Choose the files again."); }, 15 * 60 * 1000);
    lease.unref();
  };
  const existingStages = () => {
    const prepared = importedDissectionRoot(root);
    const ids = new Set<string>();
    if (existsSync(resolve(prepared, "pilot"))) ids.add("01");
    try { for (const entry of readdirSync(resolve(prepared, "stages"), { withFileTypes: true })) {
      if (entry.isDirectory() && normalizeMeshStage(entry.name) === entry.name) ids.add(entry.name);
    } } catch { /* First stage. */ }
    return [...ids].sort();
  };
  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const path = request.url?.split("?")[0] ?? "";
    if (!path.startsWith("/api/dissection/import/")) return false;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    const send = (code = 200, message?: string) => { response.statusCode = code; response.end(JSON.stringify(message ? { ...payload(), message } : payload())); };
    if (path === "/api/dissection/import/status" && request.method === "GET") { send(); return true; }
    if (path === "/api/dissection/import/begin" && request.method === "POST") {
      if (busy() || options.busy() || tasks.stopping) { send(409, "Wait for current imports and calculations to finish."); return true; }
      let id: string | null = null;
      try {
        // Reserve the shared task slot before reading the bounded metadata request.
        state = { id: randomUUID(), status: "uploading", message: "Validating file selection", logTail: [] };
        started = performance.now();
        state.timings = { version: 1, upload_seconds: 0, stages: [] };
        id = state.id;
        release = tasks.trackUpload(() => fail("Stopped by user"));
        refreshLease();
        const parts: Buffer[] = []; let length = 0;
        for await (const chunk of request) {
          length += chunk.length; if (length > 32_000) throw new Error("File list is too large.");
          parts.push(Buffer.from(chunk));
        }
        if (!busy() || state.id !== id) { send(409); return true; }
        const selection = JSON.parse(Buffer.concat(parts).toString("utf8"));
        if (!Array.isArray(selection.files)) throw new Error("Invalid file selection.");
        const error = validateMeshFiles(selection.files);
        if (error) throw new Error(error);
        const stage = normalizeMeshStage(selection.stage);
        if (!stage) throw new Error("Enter a stage from 01 to 99, optionally followed by one letter (e.g. 08b).");
        state.stage = stage;
        if (existingStages().includes(stage) || existsSync(stageDirectory(importedDissectionRoot(root), stage))) {
          fail(`Stage ${stage} already exists. Choose another stage; existing data will not be replaced.`);
          send(409); return true;
        }
        files = selection.files.map(({ name, size }: MeshFile) => ({ name, size })); uploaded = new Set();
        mkdirSync(source(), { recursive: true }); progress.reset();
        state.message = "Uploading mesh files"; refreshLease(); send(201);
      } catch (error) { if (state.id === id) fail(error instanceof Error ? error.message : "Invalid selection."); send(400); }
      return true;
    }
    const upload = path.match(/^\/api\/dissection\/import\/([a-f0-9-]{36})\/files\/(\d+)$/);
    if (upload && request.method === "POST") {
      const index = Number(upload[2]), file = files[index];
      if (state.id !== upload[1] || state.status !== "uploading" || uploading || !file || uploaded.has(index)) { send(409, "Upload is unavailable. Choose the files again."); return true; }
      uploading = true;
      const id = state.id;
      const transferStarted = performance.now();
      let bytes = 0;
      const counter = new Transform({ transform(chunk, _encoding, done) {
        bytes += chunk.length;
        done(bytes > file.size || state.id !== id || state.status !== "uploading" ? new Error("Upload stopped or exceeded the declared file size.") : null, chunk);
      } });
      const cancel = tasks.trackUpload(() => counter.destroy(new Error("Stopped by user")));
      try {
        await pipeline(request, counter, createWriteStream(resolve(source(), file.name), { flags: "wx" }));
        if (bytes !== file.size || state.status !== "uploading") throw new Error("Incomplete upload.");
        uploaded.add(index); refreshLease(); send();
      } catch (error) { fail(error instanceof Error ? error.message : "File upload failed."); if (!response.destroyed) send(400); }
      finally {
        if (state.id === id && state.timings) {
          state.timings.upload_seconds += Math.max(0, (performance.now() - transferStarted) / 1000);
          persistTimings();
        }
        uploading = false; cancel();
      }
      return true;
    }
    const prepare = path.match(/^\/api\/dissection\/import\/([a-f0-9-]{36})\/prepare$/);
    if (prepare && request.method === "POST") {
      if (state.id !== prepare[1] || state.status !== "uploading" || uploading || uploaded.size !== files.length) { send(409, "Upload all selected files before preparation."); return true; }
      const id = state.id;
      const preparationStarted = performance.now();
      try {
        const output = resolve(source(), "..", "prepared");
        state.status = "running"; state.message = "Validating associated files";
        if (lease) clearTimeout(lease); lease = null;
        const child = tasks.spawn(options.python(), [resolve(root, "registration/src/import_dissection_mesh.py"),
          "--input-dir", source(), "--output", output, "--stage", state.stage!], {
          cwd: root, windowsHide: true, env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
        });
        const log = (chunk: Buffer) => {
          progress.push(chunk);
          const lines = chunk.toString("utf8").split(/\r?\n/).filter((line) => line && !line.startsWith("[PROGRESS]"));
          state.logTail = [...state.logTail, ...lines].slice(-12);
          if (progress.current) state.message = progress.current.label;
        };
        child.stdout.on("data", log); child.stderr.on("data", log);
        child.once("error", (error) => { if (state.id === id) fail(error.message); });
        child.once("close", (code) => {
          if (state.id !== id) return;
          if (state.timings) {
            state.timings.preparation_seconds = Math.max(0, (performance.now() - preparationStarted) / 1000);
            try {
              const timingFile = resolve(output, "timings.json");
              if (statSync(timingFile).size > 64_000) throw new Error("Oversized timing report.");
              const report = JSON.parse(readFileSync(timingFile, "utf8"));
              if (report.version !== 1 || !Number.isFinite(report.elapsed_seconds) || report.elapsed_seconds < 0 || !Array.isArray(report.stages)) throw new Error("Invalid timing report.");
              state.timings.python_seconds = report.elapsed_seconds;
              state.timings.stages = report.stages.slice(0, 64).filter((entry: { name: string; seconds: number; completed: boolean }) =>
                entry && typeof entry.name === "string" && entry.name.length <= 160 && Number.isFinite(entry.seconds) && entry.seconds >= 0 && typeof entry.completed === "boolean");
            } catch { /* Older scripts and forcibly stopped processes may not have a Python report. */ }
          }
          if (state.status !== "running") { persistTimings(); return; }
          const publicationStarted = performance.now();
          try {
            if (code !== 0) throw new Error(state.logTail.at(-1) || "Surface preparation failed.");
            const metadata = JSON.parse(readFileSync(resolve(output, "manifest.json"), "utf8"));
            if (metadata.version !== 2 || metadata.stage !== state.stage || metadata.bytes !== statSync(resolve(output, "model.glb")).size) throw new Error("Prepared mesh is incomplete.");
            dissectionFrame([metadata]);
            const destination = stageDirectory(importedDissectionRoot(root), state.stage!);
            if (existsSync(destination)) throw new Error("This stage already exists.");
            mkdirSync(resolve(destination, ".."), { recursive: true });
            renameSync(output, destination);
            state.status = "completed"; state.message = "Dissection surface ready";
            if (state.timings) state.timings.publication_seconds = Math.max(0, (performance.now() - publicationStarted) / 1000);
            persistTimings(); finish();
          } catch (error) { fail(error instanceof Error ? error.message : "Could not publish the surface."); }
        });
        send(202);
      } catch (error) { fail(error instanceof Error ? error.message : "Could not start preparation."); send(500); }
      return true;
    }
    send(404, "Dissection import endpoint unavailable."); return true;
  };
  return { handle, busy, close: () => { if (busy()) fail("Stopped by user"); else finish(); } };
}
