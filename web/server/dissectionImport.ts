import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Transform } from "node:stream";
import { normalizeMeshStage, validateMeshBatch, validateMeshFiles, type MeshFile, type MeshTimings, type MeshEpochResult } from "../src/dissectionImport";
import { dissectionFrame } from "../src/dissectionData";
import { readVisualClosure } from "../src/dissectionBoundary";
import { createTaskProgress } from "./taskProgress";
import type { createTaskSupervisor } from "./taskSupervisor";
import type { createDiskGuard } from "./resourceLimits";
import { bradiphoSpecimen, type BradiphoSpecimenId } from "../src/bradiphoSpecimens";

type State = { id: string | null; status: "idle" | "uploading" | "running" | "completed" | "failed"; message: string; logTail: string[]; stage?: string; timings?: MeshTimings; epochs?: MeshEpochResult[]; mode?: "closure"; specimen?: BradiphoSpecimenId };
export const importedDissectionRoot = (root: string) => resolve(root, "Mesh", "imports", "prepared");
export const referenceDissectionRoot = (root: string, specimen: string = "bradipho-01") => {
  const definition = bradiphoSpecimen(specimen);
  if (!definition) throw new Error("Unknown reference specimen");
  return resolve(root, "Bradipho", "prepared", definition.folder);
};
const stageDirectory = (root: string, stage: string) => resolve(root, stage === "01" ? "pilot" : `stages/${stage}`);

export function createDissectionImport(root: string, tasks: ReturnType<typeof createTaskSupervisor>, options: {
  busy: () => boolean; python: () => string;
  projectRoot?: string; readOnlyReferences?: boolean;
  disk?: ReturnType<typeof createDiskGuard>;
}) {
  const projectRoot = options.projectRoot ?? root;
  let state: State = { id: null, status: "idle", message: "Choose files to import.", logTail: [] };
  let files: MeshFile[] = [];
  let uploaded = new Set<number>();
  let uploading = false;
  let generateClosure = true;
  let release: (() => void) | null = null;
  let lease: ReturnType<typeof setTimeout> | null = null;
  let started = 0;
  const persistTimings = () => {
    if (!state.id || !state.timings) return;
    state.timings.total_seconds = Math.max(0, (performance.now() - started) / 1000);
    try {
      const report = resolve(root, "Mesh", "imports", "jobs", state.id, "preparation-timings.json");
      mkdirSync(resolve(report, ".."), { recursive: true });
      writeFileSync(report + ".part", JSON.stringify({ status: state.status, stage: state.stage, epochs: state.epochs, ...state.timings }, null, 2));
      renameSync(report + ".part", report);
    } catch { state.logTail = [...state.logTail, "[INFO] Could not save timing report."].slice(-12); }
  };
  const progress = createTaskProgress();
  const busy = () => state.status === "uploading" || state.status === "running";
  const finish = () => { release?.(); release = null; if (lease) clearTimeout(lease); lease = null; };
  const fail = (message: string) => {
    state.epochs?.forEach((epoch) => { if (epoch.status === "running") epoch.status = "failed"; });
    state = { ...state, status: "failed", message }; persistTimings(); finish();
  };
  const payload = () => {
    const queue = tasks.queueStatus?.();
    return { ...state, existingStages: existingStages(), progress: busy()
      ? queue?.waiting && !queue.running ? { label: `Waiting for a compute slot (position ${queue.positions[0]})` } : progress.current : null };
  };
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
    if (path === "/api/dissection/import/closure" && request.method === "POST") {
      if (busy() || options.busy() || tasks.stopping) { send(409, "Wait for current imports and calculations to finish."); return true; }
      const id = randomUUID();
      state = { id, status: "uploading", message: "Preparing visual closure", logTail: [], mode: "closure" };
      release = tasks.trackUpload(() => fail("Stopped by user"));
      refreshLease();
      progress.reset();
      try {
        const parts: Buffer[] = []; let length = 0;
        for await (const chunk of request) { length += chunk.length; if (length > 32_000) throw new Error("Invalid closure request."); parts.push(Buffer.from(chunk)); }
        if (state.id !== id || state.status !== "uploading") { send(409); return true; }
        const selection = JSON.parse(Buffer.concat(parts).toString("utf8"));
        const definition = bradiphoSpecimen(selection.specimen);
        const reference = Boolean(definition);
        if (reference && options.readOnlyReferences) throw new Error("Reference specimens are read-only. Their visual closures must be prepared by the site administrator.");
        if (selection.specimen !== undefined && !reference) throw new Error("Unknown reference specimen.");
        state.specimen = definition?.id;
        const selectionEpochs = selection.epochs ?? [selection];
        if (!Array.isArray(selectionEpochs) || !selectionEpochs.length || selectionEpochs.length > 256) throw new Error("Select between 1 and 256 dissection epochs.");
        const keys = new Set<string>();
        const jobs = selectionEpochs.map((entry: { stage?: string; imported?: boolean }) => {
          const stage = normalizeMeshStage(entry?.stage);
          if (!stage || (reference ? entry.imported !== undefined : typeof entry.imported !== "boolean")) throw new Error("Select a valid dissection epoch.");
          const key = `${entry.imported}:${stage}`;
          if (keys.has(key)) throw new Error("An epoch is listed more than once.");
          keys.add(key);
          const folder = stageDirectory(reference ? referenceDissectionRoot(root, definition!.id) : entry.imported ? importedDissectionRoot(root) : resolve(root, "Mesh/prepared"), stage);
          const metadata = JSON.parse(readFileSync(resolve(folder, "manifest.json"), "utf8"));
          if (reference && (metadata.specimen !== definition!.id || metadata.bradipho_preparation !== 1)) throw new Error("Reference mesh is not prepared.");
          if (metadata.stage !== stage || metadata.bytes !== statSync(resolve(folder, "model.glb")).size) throw new Error("Prepared mesh is incomplete.");
          dissectionFrame([metadata]);
          let ready = false;
          try {
            const closure = resolve(folder, "closure.json");
            if (statSync(closure).size > 32_000_000) throw new Error("Oversized closure report.");
            readVisualClosure(JSON.parse(readFileSync(closure, "utf8")), metadata);
            ready = true;
          } catch { /* Missing or stale caps must be prepared. */ }
          return { stage, folder, mesh: metadata.source_file ?? `Epoch ${stage}`, ready };
        });
        state.epochs = jobs.map((job) => ({ stage: job.stage, mesh: job.mesh, status: job.ready ? "completed" : "pending" }));
        state.status = "running";
        if (lease) clearTimeout(lease); lease = null;
        const runNext = (from: number) => {
        const index = jobs.findIndex((job, i) => i >= from && !job.ready);
        if (index < 0) {
          state.status = "completed"; state.message = "Visual closures ready for review."; finish(); return;
        }
        const { folder, stage } = jobs[index];
        state.stage = stage;
        state.epochs![index].status = "running";
        state.message = `Epoch ${stage} (${index + 1}/${jobs.length}): preparing visual closure`;
        progress.reset();
        const child = tasks.spawn(options.python(), [resolve(projectRoot, "registration/src/prepare_dissection_all_closures.py"), "--folder", folder, "--stage", stage], {
          cwd: projectRoot, windowsHide: true, env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
        });
        const log = (chunk: Buffer) => {
          if (state.id !== id) return;
          progress.push(chunk);
          state.logTail = [...state.logTail, ...chunk.toString("utf8").split(/\r?\n/).filter(Boolean)].slice(-12);
        };
        child.stdout.on("data", log); child.stderr.on("data", log);
        child.once("error", (error) => { if (state.id === id) fail(error.message); });
        child.once("close", (code) => {
          if (state.id !== id || state.status !== "running") return;
          if (code !== 0) { fail(state.logTail.at(-1) || "Visual closure could not be prepared."); return; }
          state.epochs![index].status = "completed";
          try { runNext(index + 1); } catch (error) { fail(error instanceof Error ? error.message : "Could not prepare visual closure."); }
        });
        };
        runNext(0);
        send(202);
      } catch (error) { if (state.id === id) fail(error instanceof Error ? error.message : "Could not prepare visual closure."); send(400); }
      return true;
    }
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
          length += chunk.length; if (length > 64_000) throw new Error("File list is too large.");
          parts.push(Buffer.from(chunk));
        }
        if (!busy() || state.id !== id) { send(409); return true; }
        const selection = JSON.parse(Buffer.concat(parts).toString("utf8"));
        if (selection.visualClosure !== undefined && typeof selection.visualClosure !== "boolean") throw new Error("Invalid visual closure option.");
        generateClosure = selection.visualClosure !== false;
        if (!Array.isArray(selection.files)) throw new Error("Invalid file selection.");
        const batch = selection.epochs !== undefined;
        if (batch && (!Array.isArray(selection.epochs) || selection.epochs.some((epoch: unknown) => !epoch || typeof epoch !== "object"))) throw new Error("Invalid epoch list.");
        const error = batch ? validateMeshBatch(selection.files, selection.epochs, existingStages()) : validateMeshFiles(selection.files);
        if (error) throw new Error(error);
        const stage = normalizeMeshStage(batch ? selection.epochs[0].stage : selection.stage);
        if (!stage) throw new Error("Enter an epoch from 01 to 99, optionally followed by one letter (e.g. 08b).");
        state.stage = stage;
        if (batch) state.epochs = selection.epochs.map((epoch: { mesh: string; stage: string }) => ({ mesh: epoch.mesh, stage: normalizeMeshStage(epoch.stage)!, status: "pending" }));
        if (existingStages().includes(stage) || existsSync(stageDirectory(importedDissectionRoot(root), stage))) {
          fail(`Epoch ${stage} already exists. Choose another epoch; existing data will not be replaced.`);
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
      let diskLease: ReturnType<ReturnType<typeof createDiskGuard>["reserve"]> | undefined;
      let unchecked = 0;
      const counter = new Transform({ transform(chunk, _encoding, done) {
        bytes += chunk.length;
        unchecked += chunk.length;
        try { if (unchecked >= 16 * 1024 ** 2) { diskLease?.consume(unchecked); unchecked = 0; } }
        catch (error) { done(error as Error); return; }
        done(bytes > file.size || state.id !== id || state.status !== "uploading" ? new Error("Upload stopped or exceeded the declared file size.") : null, chunk);
      } });
      const cancel = tasks.trackUpload(() => counter.destroy(new Error("Stopped by user")));
      const diskTimer = setInterval(() => { try { diskLease?.consume(unchecked); unchecked = 0; } catch (error) { counter.destroy(error as Error); } }, 1000);
      diskTimer.unref();
      try {
        diskLease = options.disk?.reserve(file.size);
        await pipeline(request, counter, createWriteStream(resolve(source(), file.name), { flags: "wx" }));
        if (bytes !== file.size || state.status !== "uploading") throw new Error("Incomplete upload.");
        uploaded.add(index); refreshLease(); send();
      } catch (error) { fail(error instanceof Error ? error.message : "File upload failed."); if (!response.destroyed) send(400); }
      finally {
        clearInterval(diskTimer); diskLease?.release();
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
      const runEpoch = (index: number) => {
        const epoch = state.epochs?.[index];
        if (epoch) { state.stage = epoch.stage; epoch.status = "running"; }
        const preparationStarted = performance.now();
        const output = resolve(source(), "..", "prepared", ...(epoch ? [epoch.stage] : []));
        state.status = "running"; state.message = "Validating associated files";
        progress.reset();
        const child = tasks.spawn(options.python(), [resolve(projectRoot, "registration/src/import_dissection_mesh.py"),
          "--input-dir", source(), "--output", output, "--stage", state.stage!, ...(epoch ? ["--mesh", epoch.mesh] : []), ...(generateClosure ? ["--visual-closure"] : [])], {
          cwd: projectRoot, windowsHide: true, env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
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
            state.timings.preparation_seconds = (state.timings.preparation_seconds ?? 0) + Math.max(0, (performance.now() - preparationStarted) / 1000);
            try {
              const timingFile = resolve(output, "timings.json");
              if (statSync(timingFile).size > 64_000) throw new Error("Oversized timing report.");
              const report = JSON.parse(readFileSync(timingFile, "utf8"));
              if (report.version !== 1 || !Number.isFinite(report.elapsed_seconds) || report.elapsed_seconds < 0 || !Array.isArray(report.stages)) throw new Error("Invalid timing report.");
              state.timings.python_seconds = (state.timings.python_seconds ?? 0) + report.elapsed_seconds;
              state.timings.stages.push(...report.stages.slice(0, 64).filter((entry: { name: string; seconds: number; completed: boolean }) =>
                entry && typeof entry.name === "string" && entry.name.length <= 160 && Number.isFinite(entry.seconds) && entry.seconds >= 0 && typeof entry.completed === "boolean")
                .map((entry: MeshTimings["stages"][number]) => ({ ...entry, name: epoch ? `Epoch ${epoch.stage}: ${entry.name}` : entry.name })));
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
            if (existsSync(destination)) throw new Error("This epoch already exists.");
            mkdirSync(resolve(destination, ".."), { recursive: true });
            renameSync(output, destination);
            if (epoch) epoch.status = "completed";
            if (state.timings) state.timings.publication_seconds = (state.timings.publication_seconds ?? 0) + Math.max(0, (performance.now() - publicationStarted) / 1000);
            if (state.epochs && index + 1 < state.epochs.length) { persistTimings(); runEpoch(index + 1); return; }
            state.status = "completed"; state.message = state.epochs ? "All dissection epochs ready" : "Dissection surface ready";
            persistTimings(); finish();
          } catch (error) { fail(error instanceof Error ? error.message : "Could not publish the surface."); }
        });
      };
      try {
        if (lease) clearTimeout(lease); lease = null;
        runEpoch(0);
        send(202);
      } catch (error) { fail(error instanceof Error ? error.message : "Could not start preparation."); send(500); }
      return true;
    }
    send(404, "Dissection import endpoint unavailable."); return true;
  };
  return { handle, busy, reset: () => {
    if (busy()) throw new Error("Wait for the dissection import to finish.");
    finish(); files = []; uploaded.clear();
    state = { id: null, status: "idle", message: "Choose files to import.", logTail: [] };
    progress.reset();
  }, close: () => { if (busy()) fail("Stopped by user"); else finish(); } };
}
