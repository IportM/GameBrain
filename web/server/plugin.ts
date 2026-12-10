import { type ChildProcessWithoutNullStreams } from "node:child_process";
import { serveDissection } from "./dissection";
import { createDissectionImport } from "./dissectionImport";
import { createNativeSpaces, MAX_NATIVE_SPACES } from "./nativeSpaces";
import {
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, resolve, sep } from "node:path";
import { env as processEnv, platform } from "node:process";
import { fileURLToPath } from "node:url";

import type { IncomingMessage, ServerResponse } from "node:http";

import {
  loadConnectivityExperiment,
  loadConnectivityCatalogue,
  normalizeConnectivityExperiment,
  resolveAllenStructure,
  type AllenConnectivityExperiment,
} from "./allenApi";
import { createPythonEnvironment } from "./pythonEnvironment";
import { createProgressWatchdog } from "./progressWatchdog";
import { createRegionalMeasurements } from "./regionalMeasurements";
import { canExportLabelsOnly, invalidateRegistrationResults, readRegistrationResult, registrationMarker } from "./registrationResults";
import { createTaskSupervisor } from "./taskSupervisor";
import type { WriteStream } from "node:fs";
import { createTaskProgress } from "./taskProgress";
import type { createDiskGuard } from "./resourceLimits";
import { CONNECTIVITY_RESOLUTION_UM, downloadedExperiments, hasCurrentConnectivityQuality, invalidateConnectivityLibrary, latestReadyExperiment, nativeConnectivityMatchesSource, publishExperiment, readyExperiment, readConnectivityManifest } from "./connectivityLibrary";
type ImportStatus = "idle" | "uploading" | "running" | "completed" | "failed";
type ImportState = {
  status: ImportStatus;
  startedAt: string | null;
  finishedAt: string | null;
  message: string;
  logTail: string[];
  fileName: string | null;
};

type AllenRegistrationState = {
  status: "idle" | "running" | "completed" | "failed";
  startedAt: string | null;
  finishedAt: string | null;
  message: string;
  logTail: string[];
};

type ConnectivityState = {
  status: "idle" | "running" | "completed" | "failed";
  startedAt: string | null;
  finishedAt: string | null;
  message: string;
  logTail: string[];
  experimentId: number | null;
  metadata: AllenConnectivityExperiment | null;
};

type NativeConnectivityState = {
  status: "idle" | "running" | "completed" | "failed";
  message: string;
  logTail: string[];
};

export function createWorkspaceApi(
  projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../.."),
  environment = createPythonEnvironment(projectRoot),
  tasks = createTaskSupervisor(),
  dataRoot = projectRoot,
  disk?: ReturnType<typeof createDiskGuard>,
) {
  let python = processEnv.GAMEBRAIN_PYTHON
    ? resolve(projectRoot, processEnv.GAMEBRAIN_PYTHON)
    : platform === "win32"
      ? resolve(projectRoot, ".venv-registration", "Scripts", "python.exe")
      : resolve(projectRoot, ".venv-registration", "bin", "python");
  const missingFileMessage = (path: string) => path === python
    ? "Python introuvable. Dans le dossier web, lancez pnpm run setup puis redémarrez le site."
    : `Fichier manquant : ${path}`;
  const script = resolve(projectRoot, "registration", "src", "prepare_native_import.py");
  const registrationScript = resolve(projectRoot, "registration", "src", "map_allen_to_image.py");
  const nativeLabelsScript = resolve(projectRoot, "registration", "src", "export_native_labels_web.py");
  const nativeRegionWorkerScript = resolve(projectRoot, "registration", "src", "native_region_worker.py");
  const connectivityScript = resolve(projectRoot, "registration", "src", "prepare_connectivity_experiment.py");
  const nativeConnectivityScript = resolve(projectRoot, "registration", "src", "map_connectivity_to_image.py");
  const modalityImportScript = resolve(projectRoot, "registration", "src", "prepare_modality_import.py");
  const regionStatisticsScript = resolve(projectRoot, "registration", "src", "compute_region_statistics.py");
  const regionStatisticsExportScript = resolve(projectRoot, "registration", "src", "export_region_statistics.py");
  const importsRoot = resolve(dataRoot, "registration", "imports");
  const spaces = createNativeSpaces(importsRoot);
  const connectivityRoot = resolve(dataRoot, "registration", "connectivity");
  const persistExperimentMetadata = (id: number, metadata: AllenConnectivityExperiment | null) => {
    const directory = resolve(connectivityRoot, String(id));
    if (metadata && existsSync(directory)) {
      writeFileSync(resolve(directory, "metadata.json"), JSON.stringify(metadata), "utf8");
      invalidateConnectivityLibrary(connectivityRoot, id);
    }
  };
  let process: ChildProcessWithoutNullStreams | null = null;
  let cancellationGeneration = 0;
  let serverClosing = false;
  let maintenanceMessage = "";
  const spawnTask = tasks.spawn;
  const measurements = createRegionalMeasurements(
    { statistics: regionStatisticsScript, csv: regionStatisticsExportScript },
    (args) => spawnTask(python, args, {
      cwd: projectRoot, windowsHide: true, env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
    }),
    tasks.trackUpload,
  );
  const watchUpload = (request: IncomingMessage, destination: WriteStream, input: string, onStop: () => void) => {
    try { disk?.watchUpload(request, destination); }
    catch (error) { queueMicrotask(() => destination.destroy(error instanceof Error ? error : new Error("Disk space check failed."))); }
    let stopped = false;
    const cancel = () => {
      if (stopped) return;
      stopped = true;
      request.unpipe(destination);
      destination.destroy();
      request.resume();
      unregister();
      onStop();
    };
    const unregister = tasks.trackUpload(cancel);
    request.once("aborted", cancel);
    destination.once("finish", () => { unregister(); request.off("aborted", cancel); });
    destination.once("close", () => { unregister(); if (stopped) rmSync(input, { force: true }); });
    return () => stopped;
  };
  let registrationProcess: ChildProcessWithoutNullStreams | null = null;
  let publishedRegistration: ReturnType<typeof readRegistrationResult> = null;
  let connectivityProcess: ChildProcessWithoutNullStreams | null = null;
  let connectivityStopReason: string | null = null;
  let connectivityWatchdog: ReturnType<typeof createProgressWatchdog> | null = null;
  let nativeConnectivityProcess: ChildProcessWithoutNullStreams | null = null;
  let modalityProcess: ChildProcessWithoutNullStreams | null = null;
  let qcProcess: ChildProcessWithoutNullStreams | null = null;
  let hemisphereProcess: ChildProcessWithoutNullStreams | null = null;
  let hemisphereJob: Promise<boolean> | null = null;
  let hemisphereError = "";
  let envelopeProcess: ChildProcessWithoutNullStreams | null = null;
  let rgbUploading = false;
  let qcJob: Promise<boolean> | null = null;
  let qcReadyKey = "";
  let currentOutput: string | null = null;
  let currentConnectivityOutput: string | null = null;
  let nativeRegionQueue: Promise<unknown> = Promise.resolve();
  const nativeRegionJobs = new Map<string, Promise<boolean>>();
  let nativeRegionWorker: ChildProcessWithoutNullStreams | null = null;
  let nativeRegionWorkerKey = "";
  let nativeRegionWorkerBuffer = "";
  const nativeRegionPending = new Map<string, (success: boolean) => void>();
  const nativePickPending = new Map<string, (regionId: number | null) => void>();
  const nativeRegionsBusy = () => nativeRegionJobs.size > 0 || nativePickPending.size > 0 || hemisphereProcess !== null;
  let nativePickSequence = 0;
  const stopNativeRegionWorker = async () => {
    const worker = nativeRegionWorker;
    if (worker) await tasks.stop(worker);
    if (nativeRegionWorker !== worker) return;
    nativeRegionWorker = null;
    nativeRegionWorkerKey = "";
    nativeRegionWorkerBuffer = "";
    for (const resolvePending of nativeRegionPending.values()) resolvePending(false);
    nativeRegionPending.clear();
    for (const resolvePending of nativePickPending.values()) resolvePending(null);
    nativePickPending.clear();
  };

  const clearDirectory = (directory: string) => {
    mkdirSync(directory, { recursive: true });
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      rmSync(resolve(directory, entry.name), {
        recursive: entry.isDirectory(),
        force: true,
        maxRetries: 5,
        retryDelay: 150,
      });
    }
  };
  let state: ImportState = {
    status: "idle",
    startedAt: null,
    finishedAt: null,
    message: "Sélectionnez une image NIfTI",
    logTail: [],
    fileName: null,
  };
  let registrationState: AllenRegistrationState = {
    status: "idle",
    startedAt: null,
    finishedAt: null,
    message: "Le recalage Allen n'a pas encore été lancé",
    logTail: [],
  };
  let connectivityState: ConnectivityState = {
    status: "idle",
    startedAt: null,
    finishedAt: null,
    message: "Saisissez un identifiant d'expérience Allen",
    logTail: [],
    experimentId: null,
    metadata: null,
  };
  let nativeConnectivityState: NativeConnectivityState = {
    status: "idle",
    message: "Projetez la carte dans l'image importée",
    logTail: [],
  };
  let modalityStatus: "idle" | "uploading" | "completed" | "failed" = "idle";
  let modalityMessage = "Importez une modalité NIfTI 3D";
  const importProgress = createTaskProgress();
  const registrationProgress = createTaskProgress();
  const connectivityProgress = createTaskProgress();
  const nativeProgress = createTaskProgress();
  const modalityProgress = createTaskProgress();

  const viewerManifest = () => {
    if (!currentOutput) return null;
    const path = resolve(currentOutput, "manifest.json");
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  };

  const restoreLatestImport = () => {
    const entry = spaces.active();
    if (!entry) return;
    currentOutput = spaces.output(entry.id);
    const manifest = resolve(currentOutput, "manifest.json");
    state = {
      status: "completed",
      startedAt: null,
      finishedAt: statSync(manifest).mtime.toISOString(),
      message: "Image prête dans le visualiseur",
      logTail: [],
      fileName: entry.name,
    };
  };

  const startNativeRegionWorker = (
    labels: string,
    volumeCache: string,
    outputDir: string,
  ) => {
    const workerKey = `${labels}|${volumeCache}|${outputDir}`;
    if (nativeRegionWorker && nativeRegionWorkerKey === workerKey) {
      return nativeRegionWorker;
    }
    nativeRegionWorker?.kill();
    for (const resolvePending of nativeRegionPending.values()) resolvePending(false);
    nativeRegionPending.clear();
    for (const resolvePending of nativePickPending.values()) resolvePending(null);
    nativePickPending.clear();
    nativeRegionWorkerKey = workerKey;
    nativeRegionWorkerBuffer = "";
    nativeRegionWorker = spawnTask(
      python,
      [
        nativeRegionWorkerScript,
        "--labels",
        labels,
        "--volume-cache",
        volumeCache,
        "--output-dir",
        outputDir,
      ],
      {
        cwd: projectRoot,
        env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
        windowsHide: true,
      },
    );
    const worker = nativeRegionWorker;
    worker.stdout.on("data", (chunk: Buffer) => {
      if (worker !== nativeRegionWorker) return;
      nativeRegionWorkerBuffer += chunk.toString("utf8");
      const lines = nativeRegionWorkerBuffer.split(/\r?\n/);
      nativeRegionWorkerBuffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const message = JSON.parse(line) as {
            requestId?: string;
            regionId?: number;
            hemisphere?: string;
            ok?: boolean;
          };
          if (message.requestId !== undefined) {
            nativePickPending.get(message.requestId)?.(
              message.ok && message.regionId !== undefined && message.regionId > 0
                ? message.regionId
                : null,
            );
            nativePickPending.delete(message.requestId);
            continue;
          }
          if (message.regionId === undefined) continue;
          const key = `${message.regionId}${message.hemisphere ? ':' + message.hemisphere : ''}`;
          nativeRegionPending.get(key)?.(Boolean(message.ok));
          nativeRegionPending.delete(key);
        } catch {
          // Ignore non-protocol output from scientific libraries.
        }
      }
    });
    const stopWorker = () => {
      if (worker !== nativeRegionWorker) return;
      for (const resolvePending of nativeRegionPending.values()) resolvePending(false);
      nativeRegionPending.clear();
      for (const resolvePending of nativePickPending.values()) resolvePending(null);
      nativePickPending.clear();
      nativeRegionWorker = null;
      nativeRegionWorkerKey = "";
    };
    nativeRegionWorker.on("error", stopWorker);
    nativeRegionWorker.on("close", stopWorker);
    return nativeRegionWorker;
  };

  const warmCurrentNativeRegionWorker = () => {
    if (serverClosing || tasks.stopping || maintenanceMessage || !publishedRegistration) return;
    if (!currentOutput) return;
    const registrationOutput = resolve(currentOutput, "..", "registration");
    const labels = resolve(registrationOutput, "allen_labels_in_input_space.nii.gz");
    const nativeWeb = resolve(registrationOutput, "native-web");
    const volumeCache = resolve(nativeWeb, "detailed-labels.npy");
    if (
      existsSync(labels)
      && existsSync(volumeCache)
      && existsSync(nativeRegionWorkerScript)
    ) {
      startNativeRegionWorker(labels, volumeCache, resolve(nativeWeb, "detailed-regions"));
    }
  };

  const hemispheresReady = (registration: string) => {
    try {
      const marker = JSON.parse(readFileSync(resolve(registration, "native-web", "native-hemispheres.json"), "utf8"));
      return marker.version === 1 && marker.core_mtime_ns === statSync(resolve(registration, "registration_manifest.json"), { bigint: true }).mtimeNs.toString()
        && ["bin", "npy"].every((extension) => existsSync(resolve(registration, "native-web", `native-hemispheres.${extension}`)));
    } catch { return false; }
  };
  const ensureNativeHemispheres = (registration: string) => {
    if (hemispheresReady(registration)) return Promise.resolve(true);
    if (hemisphereJob) return hemisphereJob;
    if (tasks.stopping) { hemisphereError = "Hemisphere projection stopped."; return Promise.resolve(false); }
    if (importingImage() || registrationProcess) return Promise.resolve(false);
    const generation = cancellationGeneration;
    hemisphereError = "";
    hemisphereJob = new Promise<boolean>((done) => {
      const child = spawnTask(python, [resolve(projectRoot, "registration", "src", "prepare_native_hemispheres.py"), "--registration", registration], {
        cwd: projectRoot, windowsHide: true, env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
      });
      hemisphereProcess = child;
      child.stdout.resume();
      child.stderr.on("data", (chunk: Buffer) => { hemisphereError = (hemisphereError + chunk.toString("utf8")).slice(-3000); });
      child.once("error", (error) => { hemisphereError = error.message; done(false); });
      child.once("close", (code) => {
        if (generation !== cancellationGeneration || serverClosing || tasks.stopping) {
          hemisphereError = "Hemisphere projection stopped."; done(false); return;
        }
        const success = code === 0 && hemispheresReady(registration);
        if (!success && !hemisphereError) hemisphereError = "Hemisphere projection did not finish.";
        done(success);
      });
    }).catch((error) => { hemisphereError = String(error); return false; })
      .finally(() => { hemisphereProcess = null; hemisphereJob = null; });
    return hemisphereJob;
  };

  const ensureNativeRegionMesh = (
    labels: string,
    volumeCache: string,
    regionId: string,
    output: string,
  ) => {
    if (existsSync(output)) return Promise.resolve(true);
    const existing = nativeRegionJobs.get(output);
    if (existing) return existing;
    const generation = cancellationGeneration;
    const job = nativeRegionQueue.then(() => new Promise<boolean>((resolveJob) => {
      if (generation !== cancellationGeneration || tasks.stopping) { resolveJob(false); return; }
      if (existsSync(output)) {
        resolveJob(true);
        return;
      }
      const outputDir = dirname(output);
      const worker = startNativeRegionWorker(labels, volumeCache, outputDir);
      nativeRegionPending.set(regionId, (success) => resolveJob(success && existsSync(output)));
      worker.stdin.write(`${regionId}\n`);
    }));
    nativeRegionQueue = job.catch(() => false);
    nativeRegionJobs.set(output, job);
    void job.finally(() => nativeRegionJobs.delete(output));
    return job;
  };

  const pickNativeRegion = (
    point: [number, number, number],
    direction: [number, number, number],
  ) => {
    if (!currentOutput || !publishedRegistration) return Promise.resolve<number | null>(null);
    const registrationOutput = resolve(currentOutput, "..", "registration");
    const labels = resolve(registrationOutput, "allen_labels_in_input_space.nii.gz");
    const nativeWeb = resolve(registrationOutput, "native-web");
    const volumeCache = resolve(nativeWeb, "detailed-labels.npy");
    if (!existsSync(labels) || !existsSync(volumeCache)) {
      return Promise.resolve<number | null>(null);
    }
    const worker = startNativeRegionWorker(labels, volumeCache, resolve(nativeWeb, "detailed-regions"));
    const requestId = `pick-${++nativePickSequence}`;
    return new Promise<number | null>((resolvePick) => {
      const timeout = setTimeout(() => {
        nativePickPending.delete(requestId);
        resolvePick(null);
      }, 3000);
      nativePickPending.set(requestId, (regionId) => {
        clearTimeout(timeout);
        resolvePick(regionId);
      });
      worker.stdin.write(`${JSON.stringify({ requestId, point, direction })}\n`);
    });
  };
  restoreLatestImport();

  const restoreLatestRegistration = () => {
    if (!currentOutput) return;
    const output = resolve(currentOutput, "..", "registration");
    const interruptionMarker = registrationMarker(output);
    if (existsSync(interruptionMarker)) {
      registrationState = {
        status: "failed",
        startedAt: null,
        finishedAt: statSync(interruptionMarker).mtime.toISOString(),
        message: "Le recalage précédent a été interrompu. Vous pouvez le relancer.",
        logTail: ["Calcul interrompu lors de l'arrêt du serveur"],
      };
      return;
    }
    publishedRegistration = readRegistrationResult(output);
    if (publishedRegistration) {
      registrationState = { status: "completed", startedAt: null, finishedAt: publishedRegistration.finishedAt,
        message: "Recalage Allen terminé", logTail: [] };
    } else if (existsSync(resolve(output, "native-web", "manifest.json"))) {
      registrationState = { status: "failed", startedAt: null, finishedAt: null,
        message: "Registration results are incomplete. Run registration again.", logTail: [] };
    }
  };
  restoreLatestRegistration();

  const restoreLatestConnectivity = (preferred?: number | null) => {
    currentConnectivityOutput = null;
    connectivityState = { status: "idle", startedAt: null, finishedAt: null,
      message: "Select an Allen experiment", logTail: [], experimentId: null, metadata: null };
    // Missing preference is a legacy import; explicit null means no experiment in this space.
    const latest = preferred === undefined ? latestReadyExperiment(connectivityRoot)
      : preferred === null ? null : readyExperiment(connectivityRoot, preferred);
    if (!latest) return;
    currentConnectivityOutput = resolve(connectivityRoot, String(latest.id), "web");
    connectivityState = {
      status: "completed",
      startedAt: null,
      finishedAt: latest.finishedAt,
      message: `Expérience Allen ${latest.id} prête`,
      logTail: [],
      experimentId: latest.id,
      metadata: latest.metadata,
    };
    if (latest.metadata) return;
    void loadConnectivityExperiment(latest.id)
      .then((metadata) => {
        persistExperimentMetadata(latest.id, metadata);
        if (connectivityState.experimentId === latest.id) {
          connectivityState = { ...connectivityState, metadata };
        }
      })
      .catch(() => undefined);
  };
  restoreLatestConnectivity(spaces.active()?.experimentId);

  const queueProgress = (child: ChildProcessWithoutNullStreams | null, progress: { label: string } | null) => {
    const position = child && !child.pid ? tasks.queueStatus?.()?.positions[0] : undefined;
    return position ? { label: `Waiting for a compute slot (position ${position})` } : progress;
  };
  const responsePayload = () => ({
    ...state,
    finishedAt: currentOutput && state.status === "completed" && existsSync(resolve(currentOutput, "manifest.json"))
      ? statSync(resolve(currentOutput, "manifest.json")).mtime.toISOString() : state.finishedAt,
    spaceId: currentOutput ? basename(resolve(currentOutput, "..")) : null,
    progress: state.status === "running" ? queueProgress(process, importProgress.current) : null,
    hasViewerAssets: Boolean(viewerManifest()),
    viewerManifest: viewerManifest(),
  });
  const modalityRoot = () => currentOutput ? resolve(currentOutput, "..", "modalities") : null;
  const modalityBinaryCache = new Map<string, {
    values: Float32Array;
    mask: Uint8Array;
    shape: [number, number, number];
  }>();
  const modalitySlice = (root: string, id: string, plane: string, index: number) => {
    const directory = resolve(root, id);
    let cached = modalityBinaryCache.get(directory);
    if (!cached) {
      const manifest = JSON.parse(readFileSync(resolve(directory, "manifest.json"), "utf8"));
      const valueBuffer = readFileSync(resolve(directory, "volume.float32"));
      const maskBuffer = readFileSync(maskAssets() ? resolve(maskAssets()!, "brain-mask.uint8") : resolve(directory, "brain-mask.uint8"));
      cached = {
        values: new Float32Array(
          valueBuffer.buffer,
          valueBuffer.byteOffset,
          valueBuffer.byteLength / Float32Array.BYTES_PER_ELEMENT,
        ),
        mask: new Uint8Array(maskBuffer.buffer, maskBuffer.byteOffset, maskBuffer.byteLength),
        shape: manifest.volume_shape,
      };
      modalityBinaryCache.set(directory, cached);
    }
    const [axis0, axis1, axis2] = cached.shape;
    const count = plane === "coronal" ? axis0 : plane === "sagittal" ? axis2 : axis1;
    if (!Number.isInteger(index) || index < 0 || index >= count) return null;
    const width = plane === "sagittal" ? axis0 : axis2;
    const height = plane === "coronal" ? axis1 : plane === "sagittal" ? axis1 : axis0;
    const values = new Float32Array(width * height);
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const a = plane === "coronal" ? index : plane === "sagittal" ? axis0 - 1 - x : y;
        const b = plane === "axial" ? index : y;
        const c = plane === "sagittal" ? index : x;
        const source = (a * axis1 + b) * axis2 + c;
        const target = y * width + x;
        values[target] = cached.values[source];
        mask[target] = cached.mask[source];
      }
    }
    return {
      bytes: Buffer.concat([
        Buffer.from(values.buffer, values.byteOffset, values.byteLength),
        Buffer.from(mask.buffer, mask.byteOffset, mask.byteLength),
      ]),
      width,
      height,
    };
  };
  const currentRareInput = () => {
    if (!currentOutput) return null;
    const fa = viewerManifest()?.native?.fa;
    if (fa) {
      if (!/^native-fa\/\d+\/reference\.nii\.gz$/.test(fa.reference_path)) return null;
      const reference = resolve(currentOutput, fa.reference_path);
      return existsSync(reference) ? reference : null;
    }
    const job = resolve(currentOutput, "..");
    if (viewerManifest()?.reindexed_reference === true) {
      const reference = resolve(job, "extraction", "reference-ras.nii.gz");
      return existsSync(reference) ? reference : null;
    }
    return [resolve(job, "input.nii.gz"), resolve(job, "input.nii")]
      .find((path) => existsSync(path)) ?? null;
  };
  const maskAssets = () => {
    const relative = viewerManifest()?.mask_assets;
    return currentOutput && typeof relative === "string" && /^brain-masks\/\d+$/.test(relative) ? resolve(currentOutput, relative) : null;
  };
  const brainMaskInput = () => currentOutput
    ? resolve(maskAssets() ?? resolve(currentOutput, "..", "extraction"), "brain_mask.nii.gz") : null;
  const modalityRecords = () => {
    const root = modalityRoot();
    if (!root || !existsSync(root)) return [];
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^[a-zA-Z0-9_-]+$/.test(entry.name))
      .map((entry) => {
        const manifestPath = resolve(root, entry.name, "manifest.json");
        if (!existsSync(manifestPath)) return null;
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
        return {
          id: entry.name,
          name: String(manifest.name),
          sourceFile: String(manifest.source_file),
          geometryStatus: manifest.geometry_status,
          shape: manifest.shape,
          spacingMm: manifest.spacing_mm,
          sourceShape: manifest.source_shape,
          sourceSpacingMm: manifest.source_spacing_mm,
          finiteVoxels: Number(manifest.finite_voxels),
          nonzeroVoxels: Number(manifest.nonzero_voxels),
          valueRange: manifest.value_range,
          percentiles: manifest.percentiles,
          sliceCounts: manifest.slice_counts,
          volumeShape: manifest.volume_shape,
        };
      })
      .filter(Boolean);
  };
  const modalityResponsePayload = () => ({
    progress: modalityStatus === "uploading" ? queueProgress(modalityProcess, modalityProgress.current) : null,
    status: modalityStatus,
    message: modalityMessage,
    modalities: modalityRecords(),
  });
  const registrationResponsePayload = () => ({
    ...registrationState,
    progress: registrationState.status === "running" ? queueProgress(registrationProcess, registrationProgress.current) : null,
    hasNativeAssets: Boolean(publishedRegistration),
    nativeRegionIds: publishedRegistration?.regionIds ?? [],
  });
  const pushLog = (chunk: Buffer) => {
    const lines = chunk.toString("utf8").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("[PROGRESS]"));
    state = { ...state, logTail: [...state.logTail, ...lines].slice(-8) };
  };
  const pushRegistrationLog = (chunk: Buffer) => {
    const lines = chunk.toString("utf8").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("[PROGRESS]"));
    registrationState = {
      ...registrationState,
      logTail: [...registrationState.logTail, ...lines].slice(-12),
    };
  };
  const connectivityResponsePayload = () => {
    const manifestPath = currentConnectivityOutput
      ? resolve(currentConnectivityOutput, "manifest.json")
      : null;
    const nativeOutput = currentOutput && publishedRegistration && connectivityState.experimentId
      ? resolve(currentOutput, "..", "registration", "native-connectivity", String(connectivityState.experimentId), "web")
      : null;
    const nativeManifest = nativeOutput ? resolve(nativeOutput, "manifest.json") : null;
    const sourceData = readConnectivityManifest(manifestPath, connectivityState.experimentId);
    const nativeData = readConnectivityManifest(nativeManifest, connectivityState.experimentId);
    const nativeReady = Boolean(sourceData && nativeData && nativeConnectivityMatchesSource(nativeData, sourceData)
      && (!viewerManifest()?.native || nativeData.voxel_layout === "ras-native-v1"));
    return {
      ...connectivityState,
      progress: connectivityState.status === "running" ? queueProgress(connectivityProcess, connectivityProgress.current) : null,
      nativeProgress: nativeConnectivityState.status === "running" ? queueProgress(nativeConnectivityProcess, nativeProgress.current) : null,
      hasViewerAssets: Boolean(sourceData),
      viewerManifest: sourceData,
      nativeStatus: nativeConnectivityState.status === "idle" && nativeReady ? "completed" : nativeConnectivityState.status,
      nativeFinishedAt: nativeReady && nativeManifest
        ? statSync(nativeManifest).mtime.toISOString() : null,
      nativeMessage: nativeConnectivityState.message,
      nativeLogTail: nativeConnectivityState.logTail,
      hasNativeViewerAssets: nativeReady,
      nativeViewerManifest: nativeReady ? nativeData : null,
    };
  };
  const pushConnectivityLog = (chunk: Buffer) => {
    const lines = chunk.toString("utf8").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("[PROGRESS]"));
    const phase = [...lines].reverse().find((line) => /^\[(INFO|OK|CACHE)\]/.test(line));
    if (phase && connectivityState.status === "running") connectivityWatchdog?.progress();
    connectivityState = {
      ...connectivityState,
      message: connectivityState.status === "running" && phase
        ? phase.replace(/^\[(INFO|OK|CACHE)\]\s*/, "") : connectivityState.message,
      logTail: [...connectivityState.logTail, ...lines].slice(-10),
    };
  };
  const importingImage = () => Boolean(process) || Boolean(envelopeProcess) || rgbUploading || state.status === "uploading";
  const clearSubjectResults = () => {
    publishedRegistration = null;
    registrationState = { status: "idle", startedAt: null, finishedAt: null,
      message: "Le recalage Allen n'a pas encore été lancé", logTail: [] };
    nativeConnectivityState = { status: "idle", message: "Projetez la carte dans l'image importée", logTail: [] };
    modalityStatus = "idle";
    modalityMessage = "Importez une modalité NIfTI 3D";
    modalityBinaryCache.clear();
    qcReadyKey = "";
  };
  const start = (input: string, output: string, fileName: string, previousFileName: string | null = null, native = false, withoutMask = false) => {
    if (process) return;
    const prepareScript = native ? resolve(projectRoot, "registration", "src", "prepare_native_viewer.py") : script;
    const missing = [python, prepareScript, input].find((path) => !existsSync(path));
    if (missing) {
      state = { ...state, status: "failed", finishedAt: new Date().toISOString(), message: missingFileMessage(missing) };
      return;
    }
    state = {
      status: "running",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      message: native || withoutMask ? "Preparing native image" : "Extraction du cerveau et préparation de l'image",
      logTail: [native || withoutMask ? "Native grid, no extraction or registration" : "Extraction cérébrale en cours"],
      fileName,
    };
    const child = spawnTask(python, [prepareScript, "--input", input, "--output", output, ...(withoutMask ? ["--skip-extraction"] : [])], {
      cwd: projectRoot,
      env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
      windowsHide: true,
    });
    process = child;
    process.stdout.on("data", pushLog);
    importProgress.reset();
    process.stdout.on("data", (chunk: Buffer) => importProgress.push(chunk));
    process.stderr.on("data", pushLog);
    process.on("error", (error) => {
      state = { ...state, status: "failed", finishedAt: new Date().toISOString(), message: error.message, fileName: currentOutput ? previousFileName : fileName };
      process = null;
    });
    process.on("close", (code) => {
      if (process !== child) return;
      let succeeded = code === 0 && existsSync(resolve(output, "manifest.json"));
      if (succeeded) {
        try {
          if (currentOutput) spaces.remember(currentOutput, previousFileName, connectivityState.experimentId);
          spaces.remember(output, fileName, null);
          spaces.setActive(basename(resolve(output, "..")));
          currentOutput = output;
          clearSubjectResults();
          restoreLatestConnectivity(null);
        } catch (error) {
          succeeded = false;
          state.logTail.push(error instanceof Error ? error.message : "Could not save native space.");
        }
      }
      const lastLogLine = state.logTail[state.logTail.length - 1];
      state = {
        ...state,
        status: succeeded ? "completed" : "failed",
        fileName: succeeded || !currentOutput ? fileName : previousFileName,
        finishedAt: new Date().toISOString(),
        message: succeeded
          ? "Image prête dans le visualiseur"
          : lastLogLine || `L'import s'est arrêté avec le code ${code ?? "inconnu"}`,
      };
      process = null;
    });
  };

  const dissectionImport = createDissectionImport(dataRoot, tasks, {
    disk,
    projectRoot, readOnlyReferences: dataRoot !== projectRoot,
    python: () => python,
    busy: () => Boolean(maintenanceMessage) || tasks.active(nativeRegionWorker) || importingImage() || nativeRegionsBusy() || measurements.inUse(),
  });
  const checkEnvironment = async () => {
    const report = await environment.check();
    if (serverClosing) return;
    if (report.selected) python = report.selected.python;
    if (report.status === "ready") warmCurrentNativeRegionWorker();
  };
  return {
    busy: () => tasks.active(nativeRegionWorker) || nativeRegionsBusy() || measurements.inUse() || dissectionImport.busy(),
    async close() {
      serverClosing = true;
      dissectionImport.close();
      cancellationGeneration += 1;
      await tasks.stopAll();
      modalityBinaryCache.clear();
      invalidateConnectivityLibrary(connectivityRoot);
    },
    start() {
      const report = environment.getReport();
      if (report.status === "ready" && report.selected) {
        python = report.selected.python;
        warmCurrentNativeRegionWorker();
      } else void checkEnvironment();
    },
    async handle(request: IncomingMessage, response: ServerResponse, next: () => void) {
        const requestGeneration = cancellationGeneration;
        if (disk && request.method === "POST" && (/^\/api\/(?:import\/(?:start|brain-mask|fa|rgb|tractograms)|modalities\/import)$/.test(request.url ?? "")
          || request.url?.startsWith("/api/dissection/import/"))) {
          try { disk.check(Number(request.headers["content-length"] ?? 0)); }
          catch (error) {
            response.statusCode = 507; response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ message: error instanceof Error ? error.message : "Disk space check failed." })); return;
          }
        }
        if (request.url?.startsWith("/api/dissection/import/") && await dissectionImport.handle(request, response)) return;
        if (serveDissection(request, response, dataRoot, projectRoot)) return;
        if (dissectionImport.busy() && request.url?.startsWith("/api/") && request.method !== "GET" && request.url !== "/api/tasks/cancel") {
          response.statusCode = 409;
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify({ message: "Wait for the dissection import to finish." }));
          return;
        }
        const currentSpaceId = currentOutput ? basename(resolve(currentOutput, "..")) : "none";
        const requestedSpace = request.headers["x-gamebrain-space"]
          ?? (request.url?.startsWith("/api/") ? new URL(request.url, "http://localhost").searchParams.get("space") : null);
        if (request.url?.startsWith("/api/") && !request.url.startsWith("/api/spaces") && requestedSpace && requestedSpace !== currentSpaceId) {
          response.statusCode = 409;
          response.setHeader("X-GameBrain-Space-Changed", "1");
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify({ message: "Active native space changed. Reload the page before continuing." }));
          return;
        }
        if (request.url === "/api/spaces" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end(JSON.stringify({ spaces: spaces.list(), activeId: currentOutput ? basename(resolve(currentOutput, "..")) : null, limit: MAX_NATIVE_SPACES }));
          return;
        }
        const activation = request.url?.match(/^\/api\/spaces\/([a-zA-Z0-9_-]{1,240})\/activate$/);
        if (activation && request.method === "POST") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          if (requestedSpace && requestedSpace !== currentSpaceId) { response.statusCode = 409; response.end(JSON.stringify({ message: "Active space changed. Reload before switching." })); return; }
          if (maintenanceMessage || tasks.stopping || tasks.active(nativeRegionWorker) || importingImage() || nativeRegionsBusy() || measurements.inUse()) {
            response.statusCode = 409; response.end(JSON.stringify({ message: "Wait for imports and calculations to finish before switching native spaces." })); return;
          }
          const target = spaces.list().find((entry) => entry.id === activation[1]);
          if (!target) { response.statusCode = 404; response.end(JSON.stringify({ message: "Native space is unavailable." })); return; }
          maintenanceMessage = "Switching native space. Please retry.";
          try {
            if (currentOutput) spaces.remember(currentOutput, state.fileName, connectivityState.experimentId);
            await stopNativeRegionWorker();
            cancellationGeneration += 1;
            spaces.setActive(target.id);
            clearSubjectResults();
            hemisphereError = ""; hemisphereJob = null; qcJob = null;
            restoreLatestImport(); restoreLatestRegistration(); restoreLatestConnectivity(target.experimentId);
            response.end(JSON.stringify({ activeId: target.id }));
          } catch (error) {
            response.statusCode = 500; response.end(JSON.stringify({ message: error instanceof Error ? error.message : "Could not switch native spaces." }));
          } finally { maintenanceMessage = ""; }
          return;
        }
        if (request.url === "/api/tasks/status" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end(JSON.stringify({ running: tasks.active(nativeRegionWorker) || nativeRegionJobs.size > 0 || measurements.inUse(), stopping: tasks.stopping, dissection: dissectionImport.busy(), queue: tasks.queueStatus?.() ?? null }));
          return;
        }
        if (maintenanceMessage && request.url?.startsWith("/api/") && !(request.method === "GET" && /\/(status|environment)$/.test(request.url))) {
          response.statusCode = 409;
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          const group = request.url.split("/")[2];
          const state = group === "modalities" ? modalityResponsePayload()
            : group === "import" ? responsePayload()
            : group === "allen-registration" ? registrationResponsePayload()
            : group === "connectivity" ? connectivityResponsePayload() : {};
          response.end(JSON.stringify({ ...state, message: maintenanceMessage }));
          return;
        }
        if (request.url === "/api/tasks/cancel" && request.method === "DELETE") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          const interrupted = {
            image: Boolean(process) || state.status === "uploading", registration: Boolean(registrationProcess),
            connectivity: Boolean(connectivityProcess), native: Boolean(nativeConnectivityProcess),
            modality: Boolean(modalityProcess) || modalityStatus === "uploading",
          };
          const interruptedNativeManifest = interrupted.native && currentOutput && connectivityState.experimentId
            ? resolve(currentOutput, "..", "registration", "native-connectivity", String(connectivityState.experimentId), "web", "manifest.json")
            : null;
          cancellationGeneration += 1;
          if (interrupted.connectivity) connectivityStopReason = "Stopped by user";
          connectivityWatchdog?.stop();
          try {
            await tasks.stopAll();
            await stopNativeRegionWorker();
            const finishedAt = new Date().toISOString();
            if (interrupted.image && state.status !== "completed") state = { ...state, status: "failed", finishedAt, message: "Stopped by user" };
            if (interrupted.registration && registrationState.status !== "completed") {
              registrationState = { ...registrationState, status: "failed", finishedAt, message: "Stopped by user" };
            }
            if (interrupted.connectivity && connectivityState.status !== "completed") {
              connectivityState = { ...connectivityState, status: "failed", finishedAt, message: "Stopped by user" };
              invalidateConnectivityLibrary(connectivityRoot);
            }
            if (interrupted.native && nativeConnectivityState.status !== "completed") {
              nativeConnectivityState = { ...nativeConnectivityState, status: "failed", message: "Stopped by user" };
              if (interruptedNativeManifest) rmSync(interruptedNativeManifest, { force: true });
            }
            if (interrupted.modality && modalityStatus !== "completed") { modalityStatus = "failed"; modalityMessage = "Stopped by user"; }
            response.end(JSON.stringify({ image: responsePayload(), registration: registrationResponsePayload(), connectivity: connectivityResponsePayload(), modalities: modalityResponsePayload() }));
          } catch (error) {
            response.statusCode = 500;
            response.end(JSON.stringify({ message: error instanceof Error ? error.message : "Could not stop active tasks" }));
          }
          return;
        }
        if (tasks.stopping && request.url?.startsWith("/api/") && !/\/(?:status|environment)(?:\?|$)/.test(request.url)) {
          response.statusCode = 409;
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify({ message: "Tasks are being stopped" }));
          return;
        }
        if (request.url === "/api/environment" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end(JSON.stringify(environment.getReport()));
          return;
        }
        if (request.url === "/api/environment/recheck" && request.method === "POST") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          if (process || envelopeProcess || rgbUploading || registrationProcess || modalityProcess || connectivityProcess || nativeConnectivityProcess || qcProcess || hemisphereProcess || modalityStatus === "uploading") {
            response.statusCode = 409;
            response.end(JSON.stringify({ message: "Un traitement est déjà en cours" }));
            return;
          }
          void checkEnvironment();
          response.statusCode = 202;
          response.end(JSON.stringify(environment.getReport()));
          return;
        }
        if (request.url === "/api/sessions/import") {
          response.statusCode = 410;
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify({ message: "Session registration was removed. Import a separate native space through My data." }));
          return;
        }
        if (request.method === "POST" && /^\/api\/(?:import\/(?:start|brain-mask)|allen-registration\/start|modalities\/import|connectivity\/(?:start|native\/start))$/.test(request.url ?? "")
          && environment.getReport().status !== "ready") {
          response.statusCode = 503;
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify({ status: "failed", modalities: [], message: "Installation Python incomplète. Vérifiez les dépendances au démarrage." }));
          return;
        }
        if (request.url === "/api/import/status" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify(responsePayload()));
          return;
        }
        if (request.url === "/api/modalities/status" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify(modalityResponsePayload()));
          return;
        }
        if (request.url === "/api/import/brain-mask" && request.method === "POST") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          const reference = currentRareInput();
          if (!currentOutput || !reference || viewerManifest()?.import_mode === "native" || viewerManifest()?.mask_available !== false) {
            response.statusCode = 409; response.end(JSON.stringify({ message: "Choose a scalar reference without a brain mask first." })); return;
          }
          if (importingImage() || registrationProcess || modalityProcess || modalityStatus === "uploading" || tasks.stopping) {
            response.statusCode = 409; response.end(JSON.stringify({ message: "Wait for the current image task to finish." })); return;
          }
          if (request.headers["x-modality-alignment"] !== "reference-aligned") {
            response.statusCode = 422; response.end(JSON.stringify({ message: "Anatomical data must already be aligned to the reference." })); return;
          }
          let fileName = "";
          try { fileName = basename(decodeURIComponent(String(request.headers["x-file-name"] ?? ""))); } catch { /* Rejected below. */ }
          const size = Number(request.headers["content-length"]);
          if (!/\.nii(?:\.gz)?$/i.test(fileName) || !Number.isSafeInteger(size) || size <= 0 || size > 1_000_000_000) {
            response.statusCode = 400; response.end(JSON.stringify({ message: "Choose a T2 anatomical NIfTI under 1 GB." })); return;
          }
          const web = currentOutput, relative = `brain-masks/${Date.now()}`, bundle = resolve(web, relative);
          mkdirSync(bundle, { recursive: true });
          const input = resolve(bundle, fileName.toLowerCase().endsWith(".gz") ? "source.nii.gz" : "source.nii");
          modalityStatus = "uploading"; modalityMessage = "Preparing brain mask"; modalityProgress.reset();
          let publishedAnatomy: string | null = null, maskPublished = false;
          try {
            const destination = createWriteStream(input, { flags: "wx" });
            const stopped = watchUpload(request, destination, input, () => { modalityStatus = "failed"; modalityMessage = "Stopped by user"; });
            await new Promise<void>((done, fail) => { destination.once("finish", done); destination.once("error", fail); destination.once("close", done); request.pipe(destination); });
            if (stopped() || requestGeneration !== cancellationGeneration) throw new Error("Stopped by user");
            if (statSync(input).size !== size) throw new Error("The anatomical image upload is incomplete.");
            const child = spawnTask(python, [resolve(projectRoot, "registration/src/prepare_reference_mask.py"),
              "--input", input, "--reference", reference, "--output", bundle, "--modalities", modalityRoot()!, "--source-name", fileName],
              { cwd: projectRoot, windowsHide: true, env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" } });
            modalityProcess = child;
            let diagnostic = "", launchError = "";
            child.stdout.on("data", (chunk: Buffer) => modalityProgress.push(chunk));
            child.stderr.on("data", (chunk: Buffer) => { diagnostic = (diagnostic + chunk.toString("utf8")).slice(-4000); });
            child.once("error", (error) => { launchError = error.message; });
            const code = await new Promise<number | null>((done) => child.once("close", done));
            if (code !== 0 || launchError || requestGeneration !== cancellationGeneration || currentOutput !== web) throw new Error(launchError || diagnostic.trim() || "Brain extraction interrupted.");
            if (["web/subject.glb", "brain_mask.nii.gz", "brain_extracted.nii.gz", "brain-mask.uint8", "anatomical-modality/manifest.json"].some((file) => !existsSync(resolve(bundle, file)))) throw new Error("Brain mask preparation is incomplete.");
            const manifest = viewerManifest();
            const pending = resolve(web, "manifest.json.part");
            writeFileSync(pending, JSON.stringify({ ...manifest, mask_available: true, mask_assets: relative, mask_source: fileName }));
            const modalityDirectory = resolve(modalityRoot()!, `anatomical-${basename(bundle)}`);
            mkdirSync(modalityRoot()!, { recursive: true });
            renameSync(resolve(bundle, "anatomical-modality"), modalityDirectory);
            publishedAnatomy = modalityDirectory;
            renameSync(pending, resolve(web, "manifest.json"));
            maskPublished = true;
            modalityBinaryCache.clear();
            state = { ...state, finishedAt: new Date().toISOString() };
            modalityStatus = "completed"; modalityMessage = "Brain mask ready";
            response.end(JSON.stringify({ image: responsePayload() }));
          } catch (error) {
            if (publishedAnatomy && !maskPublished) renameSync(publishedAnatomy, resolve(bundle, "anatomical-modality"));
            modalityStatus = "failed"; modalityMessage = error instanceof Error ? error.message : "Brain mask preparation failed.";
            if (!response.destroyed && !response.writableEnded) { response.statusCode = 422; response.end(JSON.stringify({ message: modalityMessage })); }
          } finally { modalityProcess = null; }
          return;
        }
        if (request.url === "/api/modalities/import" && request.method === "POST") {
          const alignment = request.headers["x-modality-alignment"];
          if (alignment !== "reference-aligned") {
            response.statusCode = 422;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...modalityResponsePayload(), status: "failed", message: "Confirm that this modality is already anatomically aligned to the active reference. Import another acquisition as a separate native space." }));
            return;
          }
          const rareInput = currentRareInput();
          const brainMask = brainMaskInput();
          if (!currentOutput || !rareInput || viewerManifest()?.import_mode === "native") {
            response.statusCode = 409;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...modalityResponsePayload(), status: "failed", message: "Import a scalar reference image first." }));
            return;
          }
          if (modalityProcess || importingImage() || registrationProcess || modalityStatus === "uploading") {
            response.statusCode = 409;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...modalityResponsePayload(), message: "Un traitement est déjà en cours" }));
            return;
          }
          const encodedFileName = request.headers["x-file-name"];
          const encodedModalityName = request.headers["x-modality-name"];
          const fileName = basename(
            typeof encodedFileName === "string" ? decodeURIComponent(encodedFileName) : "",
          );
          const requestedName = typeof encodedModalityName === "string"
            ? decodeURIComponent(encodedModalityName).trim().slice(0, 80)
            : "";
          const lowerName = fileName.toLocaleLowerCase();
          if (!fileName || !requestedName || (!lowerName.endsWith(".nii") && !lowerName.endsWith(".nii.gz"))) {
            response.statusCode = 400;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...modalityResponsePayload(), status: "failed", message: "Nom et fichier NIfTI 3D requis" }));
            return;
          }
          const contentLength = Number(request.headers["content-length"] ?? 0);
          if (!Number.isFinite(contentLength) || contentLength <= 0 || contentLength > 2_000_000_000) {
            response.statusCode = 413;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...modalityResponsePayload(), status: "failed", message: "Taille de fichier invalide" }));
            return;
          }
          const stem = fileName.replace(/\.nii(?:\.gz)?$/i, "").replace(/[^a-zA-Z0-9_-]+/g, "-");
          const id = `${stem || "modalite"}-${Date.now()}`;
          const root = modalityRoot()!;
          const output = resolve(root, id);
          const extension = lowerName.endsWith(".nii.gz") ? ".nii.gz" : ".nii";
          const input = resolve(output, `source${extension}`);
          mkdirSync(output, { recursive: true });
          modalityStatus = "uploading";
          modalityMessage = "Import et validation de la modalité";
          modalityProgress.reset();
          const destination = createWriteStream(input, { flags: "wx" });
          const uploadStopped = watchUpload(request, destination, input, () => {
            modalityStatus = "failed"; modalityMessage = "Stopped by user";
            if (!response.writableEnded && !response.destroyed) { response.statusCode = 409; response.end(JSON.stringify(modalityResponsePayload())); }
          });
          request.pipe(destination);
          destination.on("finish", () => {
            if (uploadStopped()) return;
            modalityProcess = spawnTask(
              python,
              [
                modalityImportScript,
                "--input", input,
                "--reference", rareInput,
                ...(brainMask && existsSync(brainMask) ? ["--mask", brainMask] : []),
                "--output", output,
                "--name", requestedName,
                "--source-name", fileName,
              ],
              {
                cwd: projectRoot,
                env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
                windowsHide: true,
              },
            );
            let diagnostics = "";
            modalityProcess.stdout.on("data", (chunk: Buffer) => { diagnostics += chunk.toString("utf8"); });
            modalityProcess.stdout.on("data", (chunk: Buffer) => modalityProgress.push(chunk));
            modalityProcess.stderr.on("data", (chunk: Buffer) => { diagnostics += chunk.toString("utf8"); });
            modalityProcess.on("error", (error) => {
              modalityStatus = "failed";
              modalityMessage = error.message;
              modalityProcess = null;
              if (!response.headersSent) {
                response.statusCode = 500;
                response.setHeader("Content-Type", "application/json; charset=utf-8");
                response.end(JSON.stringify(modalityResponsePayload()));
              }
            });
            modalityProcess.on("close", (code) => {
              const succeeded = code === 0 && existsSync(resolve(output, "manifest.json"));
              modalityStatus = succeeded ? "completed" : "failed";
              modalityMessage = succeeded
                ? "Modalité prête"
                : diagnostics.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? "Validation impossible";
              modalityProcess = null;
              if (!succeeded) rmSync(output, { recursive: true, force: true });
              if (!response.headersSent) {
                response.statusCode = succeeded ? 201 : 422;
                response.setHeader("Content-Type", "application/json; charset=utf-8");
                response.end(JSON.stringify(modalityResponsePayload()));
              }
            });
          });
          destination.on("error", (error) => {
            modalityStatus = "failed";
            modalityMessage = error.message;
            rmSync(output, { recursive: true, force: true });
            if (!response.headersSent) {
              response.statusCode = 500;
              response.setHeader("Content-Type", "application/json; charset=utf-8");
              response.end(JSON.stringify(modalityResponsePayload()));
            }
          });
          return;
        }
        const measurement = measurements.handle(request, response, publishedRegistration ? currentOutput : null,
          () => requestGeneration !== cancellationGeneration || tasks.stopping);
        if (measurement) { await measurement; return; }
        if (request.url?.startsWith("/api/modalities/") && request.method === "DELETE") {
          if (modalityProcess || modalityStatus === "uploading") {
            response.statusCode = 409;
            response.end(JSON.stringify({ ...modalityResponsePayload(), message: "Un import est en cours" }));
            return;
          }
          const id = decodeURIComponent(new URL(request.url, "http://localhost").pathname.slice("/api/modalities/".length));
          const root = modalityRoot();
          if (!root || !/^[a-zA-Z0-9_-]+$/.test(id)) {
            response.statusCode = 400;
            response.end(JSON.stringify({ ...modalityResponsePayload(), message: "Modalité invalide" }));
            return;
          }
          const target = resolve(root, id);
          if (!target.toLocaleLowerCase().startsWith(`${resolve(root).toLocaleLowerCase()}${sep}`)) {
            response.statusCode = 400;
            response.end(JSON.stringify({ ...modalityResponsePayload(), message: "Chemin invalide" }));
            return;
          }
          if (measurements.inUse(target)) {
            response.statusCode = 409;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...modalityResponsePayload(), message: "Wait for the measurement or CSV export to finish before removing this modality." }));
            return;
          }
          modalityBinaryCache.delete(target);
          rmSync(target, { recursive: true, force: true });
          modalityStatus = "idle";
          modalityMessage = "Modalité supprimée";
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify(modalityResponsePayload()));
          return;
        }
        if (request.url?.startsWith("/api/modalities/") && request.method === "GET") {
          const pathname = new URL(request.url, "http://localhost").pathname;
          const match = pathname.match(
            /^\/api\/modalities\/([a-zA-Z0-9_-]+)\/((?:slices|slices-masked)\/(coronal|sagittal|axial)\/(?:coronal|sagittal|axial)-\d{3,4}\.webp)$/,
          );
          const volumeMatch = pathname.match(
            /^\/api\/modalities\/([a-zA-Z0-9_-]+)\/(volume\.float32|brain-mask\.uint8)$/,
          );
          const rawSliceMatch = pathname.match(
            /^\/api\/modalities\/([a-zA-Z0-9_-]+)\/raw-slice\/(coronal|sagittal|axial)\/(\d+)$/,
          );
          const root = modalityRoot();
          if ((!match && !volumeMatch && !rawSliceMatch) || !root) {
            response.statusCode = 404;
            response.end("Modalité indisponible");
            return;
          }
          if (rawSliceMatch) {
            const result = modalitySlice(root, rawSliceMatch[1], rawSliceMatch[2], Number(rawSliceMatch[3]));
            if (!result) {
              response.statusCode = 404;
              response.end("Coupe indisponible");
              return;
            }
            response.setHeader("Content-Type", "application/octet-stream");
            response.setHeader("Cache-Control", "private, no-store");
            response.setHeader("X-Slice-Width", String(result.width));
            response.setHeader("X-Slice-Height", String(result.height));
            response.end(result.bytes);
            return;
          }
          const id = match?.[1] ?? volumeMatch![1];
          const asset = match?.[2] ?? volumeMatch![2];
          const maskRoot = maskAssets();
          const maskedSlices = maskRoot && asset.startsWith("slices-masked/") ? resolve(maskRoot, "modalities", id) : null;
          const assetRoot = maskRoot && asset === "brain-mask.uint8" ? maskRoot
            : maskedSlices && existsSync(resolve(maskedSlices, asset)) ? maskedSlices : resolve(root, id);
          const path = resolve(assetRoot, asset);
          if (
            !path.toLocaleLowerCase().startsWith(`${assetRoot.toLocaleLowerCase()}${sep}`)
            || !existsSync(path)
          ) {
            response.statusCode = 404;
            response.end("Coupe indisponible");
            return;
          }
          response.setHeader("Content-Type", match ? "image/webp" : "application/octet-stream");
          response.setHeader("Cache-Control", "no-store");
          response.end(readFileSync(path));
          return;
        }
        if (request.url?.startsWith("/api/allen-registration/pick") && request.method === "GET") {
          const url = new URL(request.url, "http://localhost");
          const values = ["x", "y", "z", "dx", "dy", "dz"].map((name) =>
            Number(url.searchParams.get(name)),
          );
          if (values.some((value) => !Number.isFinite(value) || Math.abs(value) > 100)) {
            response.statusCode = 400;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ regionId: null, message: "Coordonnées invalides" }));
            return;
          }
          const regionId = await pickNativeRegion(
            [values[0], values[1], values[2]],
            [values[3], values[4], values[5]],
          );
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end(JSON.stringify({ regionId }));
          return;
        }
        if (request.url === "/api/allen-registration/status" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify(registrationResponsePayload()));
          return;
        }
        if (request.url === "/api/allen-registration/native-geometry" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          if (!currentOutput || !publishedRegistration || registrationProcess || viewerManifest()?.import_mode !== "native") {
            response.statusCode = 409; response.end(JSON.stringify({ message: "Native registration required." })); return;
          }
          try {
            const manifest = JSON.parse(readFileSync(resolve(currentOutput, "..", "registration", "registration_manifest.json"), "utf8"));
            response.end(JSON.stringify(manifest.native_geometry));
          } catch { response.statusCode = 500; response.end(JSON.stringify({ message: "Native geometry unavailable." })); }
          return;
        }
        if (request.url === "/api/allen-registration/hemispheres" && request.method === "GET") {
          response.setHeader("Cache-Control", "no-store");
          if (!currentOutput || !publishedRegistration || viewerManifest()?.import_mode !== "native" || registrationProcess) {
            response.statusCode = 409; response.end("Native registration required."); return;
          }
          const registration = resolve(currentOutput, "..", "registration");
          if (!await ensureNativeHemispheres(registration)) {
            if (hemisphereError === "Hemisphere projection stopped.") {
              response.statusCode = 409; response.end("Hemisphere projection stopped. Refresh to retry."); return;
            }
            response.statusCode = hemisphereError ? 500 : 503;
            if (hemisphereError) console.error("Native hemisphere projection:", hemisphereError);
            response.end(hemisphereError ? "Hemisphere projection failed. Check the server log." : "Hemisphere projection unavailable. Retry after the current task finishes."); return;
          }
          response.setHeader("Content-Type", "application/octet-stream");
          response.end(readFileSync(resolve(registration, "native-web", "native-hemispheres.bin")));
          return;
        }
        if (request.url === "/api/connectivity/status" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify(connectivityResponsePayload()));
          return;
        }
        if (request.url === "/api/connectivity/cancel" && request.method === "DELETE") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          if (!connectivityProcess) {
            response.statusCode = 409;
            response.end(JSON.stringify(connectivityResponsePayload()));
            return;
          }
          connectivityStopReason = "Chargement annulé par l'utilisateur";
          connectivityWatchdog?.stop();
          connectivityState = {
            ...connectivityState,
            status: "failed",
            finishedAt: new Date().toISOString(),
            message: connectivityStopReason,
          };
          await tasks.stop(connectivityProcess);
          response.statusCode = 202;
          response.end(JSON.stringify(connectivityResponsePayload()));
          return;
        }
        if (request.url === "/api/session" && request.method === "DELETE") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          if (tasks.active(nativeRegionWorker) || tasks.stopping || dissectionImport.busy() || importingImage() || registrationProcess || connectivityProcess || nativeConnectivityProcess || modalityProcess || qcProcess || hemisphereProcess || modalityStatus === "uploading" || nativeRegionsBusy() || measurements.inUse()) {
            response.statusCode = 409;
            response.end(JSON.stringify({
              ok: false,
              message: "Un traitement est en cours. Attendez sa fin avant de tout réinitialiser.",
            }));
            return;
          }
          const registrationRoot = resolve(dataRoot, "registration");
          const meshRoot = resolve(dataRoot, "Mesh");
          const targets = [
            { path: resolve(importsRoot), parent: registrationRoot },
            { path: resolve(connectivityRoot), parent: registrationRoot },
            { path: resolve(meshRoot, "prepared"), parent: meshRoot },
            { path: resolve(meshRoot, "imports"), parent: meshRoot },
          ];
          if (targets.some(({ path, parent }) => !path.toLocaleLowerCase().startsWith(`${parent.toLocaleLowerCase()}${sep}`)
            || (existsSync(parent) && lstatSync(parent).isSymbolicLink())
            || (existsSync(path) && lstatSync(path).isSymbolicLink()))) {
            response.statusCode = 500;
            response.end(JSON.stringify({ ok: false, message: "Chemin de réinitialisation invalide" }));
            return;
          }
          maintenanceMessage = "Data removal in progress. Please retry.";
          try {
            await stopNativeRegionWorker();
            modalityBinaryCache.clear();
            invalidateConnectivityLibrary(connectivityRoot);
            for (const { path } of targets) clearDirectory(path);
            dissectionImport.reset();
          } catch (error) {
            response.statusCode = 500;
            response.end(JSON.stringify({
              ok: false,
              message: error instanceof Error
                ? `Impossible de supprimer toutes les données : ${error.message}`
                : "Impossible de supprimer toutes les données",
            }));
            return;
          } finally { maintenanceMessage = ""; }
          currentOutput = null;
          currentConnectivityOutput = null;
          clearSubjectResults();
          state = {
            status: "idle",
            startedAt: null,
            finishedAt: null,
            message: "Sélectionnez une image NIfTI",
            logTail: [],
            fileName: null,
          };
          connectivityState = {
            status: "idle",
            startedAt: null,
            finishedAt: null,
            message: "Saisissez un identifiant d'expérience Allen",
            logTail: [],
            experimentId: null,
            metadata: null,
          };
          response.end(JSON.stringify({ ok: true, message: "Session entièrement réinitialisée" }));
          return;
        }
        if (request.url === "/api/connectivity/library" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          const results = downloadedExperiments(connectivityRoot).map((entry) => ({
            ...entry,
            metadata: entry.metadata ?? (entry.id === connectivityState.experimentId ? connectivityState.metadata : null),
            nativeAvailable: Boolean(currentOutput && publishedRegistration && existsSync(resolve(
              currentOutput, "..", "registration", "native-connectivity", String(entry.id), "web", "manifest.json",
            ))),
          }));
          response.end(JSON.stringify({ results }));
          return;
        }
        if (request.url === "/api/connectivity/experiments" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          try {
            const results = await loadConnectivityCatalogue();
            response.end(JSON.stringify({ results }));
          } catch (error) {
            response.statusCode = 502;
            response.end(JSON.stringify({
              message: error instanceof Error ? error.message : "Catalogue Allen indisponible",
              results: [],
            }));
          }
          return;
        }
        if (request.url?.startsWith("/api/connectivity/search") && request.method === "GET") {
          const url = new URL(request.url, "http://localhost");
          const structure = url.searchParams.get("structure")?.trim() ?? "";
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          if (!structure || structure.length > 80 || !/^[\p{L}\p{N} .,'()_/-]+$/u.test(structure)) {
            response.statusCode = 400;
            response.end(JSON.stringify({
              message: "Saisissez un nom, un acronyme ou un identifiant de région Allen valide",
              results: [],
              total: 0,
            }));
            return;
          }
          void (async () => {
            try {
              const resolvedStructure = await resolveAllenStructure(structure);
              const allenUrl = "https://api.brain-map.org/api/v2/data/ApiConnectivity/query.json"
                + `?criteria=[structure_id$eq${resolvedStructure.id}]`
                + "&num_rows=24";
              const allenResponse = await fetch(allenUrl, {
                headers: { Accept: "application/json" },
                signal: AbortSignal.timeout(20_000),
              });
              if (!allenResponse.ok) {
                throw new Error(`Allen API: ${allenResponse.status}`);
              }
              const payload = await allenResponse.json() as {
                success?: boolean;
                msg?: unknown;
                total_rows?: number;
              };
              if (payload.success === false || !Array.isArray(payload.msg)) {
                throw new Error(
                  typeof payload.msg === "string" ? payload.msg : "Réponse Allen invalide",
                );
              }
              const results = payload.msg
                .map((item) => normalizeConnectivityExperiment(item, resolvedStructure))
                .filter((item): item is AllenConnectivityExperiment => item !== null)
                .slice(0, 24);
              response.end(JSON.stringify({
                message: results.length > 0
                  ? `${results.length} expériences trouvées pour ${resolvedStructure.acronym}`
                  : `Aucune expérience trouvée pour ${resolvedStructure.acronym}`,
                structure: resolvedStructure,
                results,
                total: Number(payload.total_rows) || results.length,
              }));
            } catch (error) {
              response.statusCode = 502;
              response.end(JSON.stringify({
                message: error instanceof Error
                  ? `Recherche Allen indisponible : ${error.message}`
                  : "Recherche Allen indisponible",
                results: [],
                total: 0,
              }));
            }
          })();
          return;
        }
        if (request.url === "/api/connectivity/start" && request.method === "POST") {
          if (connectivityProcess || nativeConnectivityProcess) {
            response.statusCode = 409;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify(connectivityResponsePayload()));
            return;
          }
          const rawId = request.headers["x-experiment-id"];
          const experimentId = Number(Array.isArray(rawId) ? rawId[0] : rawId);
          if (!Number.isSafeInteger(experimentId) || experimentId <= 0) {
            response.statusCode = 400;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({
              ...connectivityResponsePayload(),
              status: "failed",
              message: "Identifiant d'expérience Allen invalide",
            }));
            return;
          }
          const output = resolve(connectivityRoot, String(experimentId));
          const cached = readyExperiment(connectivityRoot, experimentId);
          if (cached && hasCurrentConnectivityQuality(connectivityRoot, experimentId)) {
            try {
              if (currentOutput) spaces.remember(currentOutput, state.fileName, experimentId);
            } catch (error) {
              response.statusCode = 500;
              response.setHeader("Content-Type", "application/json; charset=utf-8");
              response.end(JSON.stringify({ ...connectivityResponsePayload(), message: error instanceof Error ? error.message : "Could not save this space's experiment." }));
              return;
            }
            currentConnectivityOutput = resolve(output, "web");
            connectivityState = {
              status: "completed",
              startedAt: null,
              finishedAt: cached.finishedAt,
              message: `Expérience Allen ${experimentId} chargée depuis le disque`,
              logTail: [],
              experimentId,
              metadata: cached.metadata,
            };
            const nativeReady = connectivityResponsePayload().hasNativeViewerAssets;
            nativeConnectivityState = {
              status: nativeReady ? "completed" : "idle",
              message: nativeReady
                ? "Connectivité prête dans l'image importée"
                : "Projetez la carte dans l'image importée",
              logTail: [],
            };
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify(connectivityResponsePayload()));
            if (!cached.metadata) {
              void loadConnectivityExperiment(experimentId).then((metadata) => {
                persistExperimentMetadata(experimentId, metadata);
                if (connectivityState.experimentId === experimentId) {
                  connectivityState = { ...connectivityState, metadata };
                }
              }).catch(() => undefined);
            }
            return;
          }
          const missing = [python, connectivityScript].find((path) => !existsSync(path));
          if (missing) {
            response.statusCode = 500;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...connectivityResponsePayload(), message: missingFileMessage(missing) }));
            return;
          }
          connectivityState = {
            status: "running",
            startedAt: new Date().toISOString(),
            finishedAt: null,
            message: `Chargement de l'expérience Allen ${experimentId}`,
            logTail: ["Téléchargement des cartes de projection et d'injection"],
            experimentId,
            metadata: null,
          };
          void loadConnectivityExperiment(experimentId)
            .then((metadata) => {
              persistExperimentMetadata(experimentId, metadata);
              if (connectivityState.experimentId === experimentId) {
                connectivityState = { ...connectivityState, metadata };
              }
            })
            .catch(() => undefined);
          nativeConnectivityState = {
            status: "idle",
            message: "Projetez la carte dans l'image importée",
            logTail: [],
          };
          currentConnectivityOutput = null;
          connectivityStopReason = null;
          invalidateConnectivityLibrary(connectivityRoot, experimentId);
          try {
            mkdirSync(output, { recursive: true });
            for (const file of ["manifest.json", "manifest.pending.json"]) rmSync(resolve(output, "web", file), { force: true });
            connectivityProcess = spawnTask(python, [
              connectivityScript, "--experiment-id", String(experimentId), "--resolution", String(CONNECTIVITY_RESOLUTION_UM),
              "--output", output, "--defer-publication",
            ], {
              cwd: projectRoot,
              env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
              windowsHide: true,
            });
          } catch (error) {
            connectivityState = { ...connectivityState, status: "failed", finishedAt: new Date().toISOString(),
              message: error instanceof Error ? error.message : "Could not start experiment preparation." };
            response.statusCode = 500;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify(connectivityResponsePayload()));
            return;
          }
          connectivityProcess.stdout.on("data", pushConnectivityLog);
          connectivityProgress.reset();
          connectivityProcess.stdout.on("data", (chunk: Buffer) => {
            if (connectivityProgress.push(chunk)) connectivityWatchdog?.progress();
          });
          connectivityProcess.stderr.on("data", pushConnectivityLog);
          const activeProcess = connectivityProcess;
          const startWatchdog = () => {
            if (connectivityProcess !== activeProcess || connectivityState.status !== "running" || serverClosing) return;
            connectivityWatchdog = createProgressWatchdog({
            idleMs: 5 * 60 * 1000,
            maximumMs: 30 * 60 * 1000,
            onTimeout: (reason) => {
              if (connectivityProcess !== activeProcess || connectivityState.status !== "running") return;
              connectivityStopReason = reason === "idle"
                ? "Aucune progression du chargement depuis cinq minutes"
                : "Le chargement a dépassé la limite totale de trente minutes";
              connectivityState = {
                ...connectivityState,
                status: "failed",
                finishedAt: new Date().toISOString(),
                message: connectivityStopReason,
              };
              activeProcess.kill();
            },
            });
          };
          if (tasks.queueStatus?.() && !activeProcess.pid) activeProcess.once("spawn", startWatchdog);
          else startWatchdog();
          let launchError = "";
          activeProcess.once("error", (error) => { launchError = error.message; });
          activeProcess.once("close", (code) => {
            if (connectivityProcess !== activeProcess) return;
            invalidateConnectivityLibrary(connectivityRoot, experimentId);
            connectivityWatchdog?.stop();
            connectivityWatchdog = null;
            const webOutput = resolve(output, "web");
            let failure = connectivityStopReason || launchError;
            connectivityStopReason = null;
            if (!failure && code === 0 && !serverClosing && requestGeneration === cancellationGeneration) {
              try {
                publishExperiment(connectivityRoot, experimentId);
                if (currentOutput) spaces.remember(currentOutput, state.fileName, experimentId);
                currentConnectivityOutput = webOutput;
              } catch (error) {
                failure = error instanceof Error ? error.message : "Could not publish the experiment.";
              }
            }
            const succeeded = currentConnectivityOutput === webOutput;
            const lastLogLine = connectivityState.logTail[connectivityState.logTail.length - 1];
            connectivityState = {
              ...connectivityState,
              status: succeeded ? "completed" : "failed",
              finishedAt: new Date().toISOString(),
              message: succeeded
                ? `Expérience Allen ${experimentId} prête`
                : failure || lastLogLine || `Le chargement s'est arrêté avec le code ${code ?? "inconnu"}`,
            };
            connectivityProcess = null;
          });
          response.statusCode = 202;
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify(connectivityResponsePayload()));
          return;
        }
        if (request.url === "/api/connectivity/native/start" && request.method === "POST") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          if (importingImage() || registrationProcess) {
            response.statusCode = 409;
            response.end(JSON.stringify({ ...connectivityResponsePayload(), nativeMessage: "Wait for image import or registration to finish before projecting connectivity." }));
            return;
          }
          if (nativeConnectivityProcess) {
            response.statusCode = 409;
            response.end(JSON.stringify(connectivityResponsePayload()));
            return;
          }
          if (!currentOutput || !publishedRegistration || !connectivityState.experimentId || !currentConnectivityOutput) {
            response.statusCode = 400;
            response.end(JSON.stringify({ ...connectivityResponsePayload(), nativeMessage: "Importez et recalez une image, puis chargez une expérience" }));
            return;
          }
          const registration = resolve(currentOutput, "..", "registration");
          const output = resolve(registration, "native-connectivity", String(connectivityState.experimentId));
          const missing = [python, nativeConnectivityScript, resolve(registration, "registration_manifest.json")]
            .find((path) => !existsSync(path));
          if (missing) {
            response.statusCode = 400;
            nativeConnectivityState = { status: "failed", message: missingFileMessage(missing), logTail: [] };
            response.end(JSON.stringify(connectivityResponsePayload()));
            return;
          }
          nativeConnectivityState = { status: "running", message: "Projection de la connectivité vers l'image", logTail: [] };
          const child = spawnTask(python, [
            nativeConnectivityScript,
            "--registration", registration,
            "--connectivity", resolve(currentConnectivityOutput, ".."),
            "--output", output,
          ], {
            cwd: projectRoot,
            env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
            windowsHide: true,
          });
          nativeConnectivityProcess = child;
          const pushNativeLog = (chunk: Buffer) => {
            if (nativeConnectivityProcess !== child) return;
            const lines = chunk.toString("utf8").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("[PROGRESS]"));
            nativeConnectivityState.logTail = [...nativeConnectivityState.logTail, ...lines].slice(-10);
          };
          nativeConnectivityProcess.stdout.on("data", pushNativeLog);
          nativeProgress.reset();
          nativeConnectivityProcess.stdout.on("data", (chunk: Buffer) => nativeProgress.push(chunk));
          nativeConnectivityProcess.stderr.on("data", pushNativeLog);
          nativeConnectivityProcess.on("error", (error) => {
            if (nativeConnectivityProcess !== child) return;
            nativeConnectivityState = { status: "failed", message: error.message, logTail: nativeConnectivityState.logTail };
            nativeConnectivityProcess = null;
          });
          nativeConnectivityProcess.on("close", (code) => {
            if (nativeConnectivityProcess !== child) return;
            const succeeded = code === 0 && existsSync(resolve(output, "web", "manifest.json"));
            nativeConnectivityState = {
              status: succeeded ? "completed" : "failed",
              message: succeeded ? "Connectivité prête dans l'image importée" : nativeConnectivityState.logTail.at(-1) ?? "Projection native interrompue",
              logTail: nativeConnectivityState.logTail,
            };
            nativeConnectivityProcess = null;
          });
          response.statusCode = 202;
          response.end(JSON.stringify(connectivityResponsePayload()));
          return;
        }
        if (request.url === "/api/allen-registration/start" && request.method === "POST") {
          if (!currentOutput) {
            response.statusCode = 400;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...registrationResponsePayload(), status: "failed", message: "Importez d'abord une image" }));
            return;
          }
          if (importingImage() || registrationProcess || nativeConnectivityProcess || qcProcess || hemisphereProcess || modalityProcess || modalityStatus === "uploading" || nativeRegionsBusy() || measurements.inUse(resolve(currentOutput, ".."))) {
            response.statusCode = 409;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...registrationResponsePayload(), message: "Un traitement est déjà en cours" }));
            return;
          }
          const job = resolve(currentOutput, "..");
          const nativeFA = viewerManifest()?.import_mode === "native";
          if (nativeFA && viewerManifest()?.native?.image_kind === "rgb" && !viewerManifest()?.native?.fa) {
            response.statusCode = 409;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...registrationResponsePayload(), message: "Allen registration requires a scalar reference (FA). RGB-derived intensity is display-only." }));
            return;
          }
          if (!nativeFA && viewerManifest()?.mask_available === false) {
            response.statusCode = 409; response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...registrationResponsePayload(), message: "Add a compatible T2 anatomical image to create a brain mask before Allen registration." })); return;
          }
          const brain = nativeFA ? currentRareInput() ?? "" : resolve(maskAssets() ?? resolve(job, "extraction"), "brain_extracted.nii.gz");
          const output = resolve(job, "registration");
          const interruptionMarker = registrationMarker(output);
          const existingLabels = resolve(output, "allen_labels_in_input_space.nii.gz");
          const exportOnly = !nativeFA && canExportLabelsOnly(output);
          const missing = [python, exportOnly ? nativeLabelsScript : registrationScript, exportOnly ? existingLabels : brain]
            .find((path) => !existsSync(path));
          if (missing) {
            response.statusCode = 500;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...registrationResponsePayload(), message: missingFileMessage(missing) }));
            return;
          }
          const command = exportOnly
            ? [
                nativeLabelsScript,
                "--labels",
                existingLabels,
                "--output",
                resolve(output, "native-web"),
              ]
            : [
                registrationScript,
                "--input",
                brain,
                "--output",
                output,
                "--brain-extracted",
                ...(nativeFA ? ["--fa"] : []),
                "--force",
              ];
          maintenanceMessage = "Preparing registration. Please retry.";
          try {
            if (nativeRegionWorker) await stopNativeRegionWorker();
            if (serverClosing || requestGeneration !== cancellationGeneration) throw new Error("Registration interrupted");
            const startedAt = new Date().toISOString();
            mkdirSync(output, { recursive: true });
            writeFileSync(interruptionMarker, JSON.stringify({ startedAt, mode: exportOnly ? "native-labels" : "registration" }), "utf8");
            publishedRegistration = null;
            qcReadyKey = "";
            if (!exportOnly) nativeConnectivityState = { status: "idle", message: "Projetez la carte dans l'image importée", logTail: [] };
            invalidateRegistrationResults(output, exportOnly);
            registrationState = {
              status: "running", startedAt, finishedAt: null,
              message: nativeFA ? "Experimental FA registration: affine + SyN (mutual information)" : exportOnly ? "Préparation des régions recalées" : "Recalage complet de la souris vers Allen",
              logTail: [exportOnly ? "Conversion des labels natifs" : "Préparation du recalage SyN complet"],
            };
            registrationProcess = spawnTask(python, command, {
              cwd: projectRoot, windowsHide: true, env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : "Could not start registration";
            if (!publishedRegistration) registrationState = { ...registrationState, status: "failed", message, finishedAt: new Date().toISOString() };
            response.statusCode = 500;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...registrationResponsePayload(), message }));
            return;
          } finally { maintenanceMessage = ""; }
          const child = registrationProcess;
          child.stdout.on("data", pushRegistrationLog);
          registrationProgress.reset();
          child.stdout.on("data", (chunk: Buffer) => registrationProgress.push(chunk));
          child.stderr.on("data", pushRegistrationLog);
          let launchError = "";
          child.once("error", (error) => { launchError = error.message; });
          child.once("close", (code) => {
            if (registrationProcess !== child) return;
            let message = launchError || registrationState.logTail.at(-1);
            if (!launchError && code === 0 && !serverClosing && requestGeneration === cancellationGeneration) {
              try {
                const result = readRegistrationResult(output);
                if (!result) throw new Error("Registration finished without complete annotations. Run registration again.");
                rmSync(interruptionMarker);
                publishedRegistration = result;
              } catch (error) {
                message = error instanceof Error ? error.message : "Could not publish registration results";
              }
            }
            registrationState = {
              ...registrationState,
              status: publishedRegistration ? "completed" : "failed",
              finishedAt: new Date().toISOString(),
              message: publishedRegistration
                ? "Recalage Allen terminé"
                : message || `Le recalage s'est arrêté avec le code ${code ?? "inconnu"}`,
            };
            registrationProcess = null;
            if (publishedRegistration) warmCurrentNativeRegionWorker();
          });
          response.statusCode = 202;
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end(JSON.stringify(registrationResponsePayload()));
          return;
        }
        if (request.url === "/api/import/rgb/status" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          let rgb = null;
          try { if (currentOutput) rgb = JSON.parse(readFileSync(resolve(currentOutput, "native-rgb.json"), "utf8")); } catch { /* No RGB attached. */ }
          response.end(JSON.stringify({ rgb }));
          return;
        }
        if (request.url === "/api/import/tractograms" && request.method === "GET") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          const root = currentOutput && resolve(currentOutput, "native-tractograms");
          const results = root && existsSync(root) ? readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
            if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) return [];
            try {
              const metadata = JSON.parse(readFileSync(resolve(root, entry.name, "manifest.json"), "utf8"));
              return metadata.id === entry.name ? [metadata] : [];
            } catch { return []; }
          }) : [];
          response.end(JSON.stringify({ results }));
          return;
        }
        const tractAsset = request.url && new URL(request.url, "http://localhost").pathname.match(/^\/api\/import\/tractograms\/(\d+)\/(positions|offsets)\.bin$/);
        if (tractAsset && request.method === "GET") {
          if (!currentOutput || !existsSync(resolve(currentOutput, "native-tractograms", tractAsset[1], "manifest.json"))) {
            response.statusCode = 404; response.end("Tractogram unavailable."); return;
          }
          try {
            response.setHeader("Content-Type", "application/octet-stream");
            response.setHeader("Cache-Control", "no-store");
            response.end(readFileSync(resolve(currentOutput, "native-tractograms", tractAsset[1], tractAsset[2] + ".bin")));
          } catch { response.statusCode = 404; response.end("Tractogram unavailable."); }
          return;
        }
        if ((request.url === "/api/import/rgb" || request.url === "/api/import/tractograms" || request.url === "/api/import/fa") && request.method === "POST") {
          const tractogram = request.url === "/api/import/tractograms";
          const fa = request.url === "/api/import/fa";
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          if (!currentOutput || viewerManifest()?.import_mode !== "native" || importingImage() || registrationProcess) {
            response.statusCode = 409;
            response.end(JSON.stringify({ message: "A native reference is required and must not be processing." }));
            return;
          }
          if (fa && (viewerManifest()?.native?.image_kind !== "rgb" || viewerManifest()?.native?.fa || publishedRegistration)) {
            response.statusCode = 409;
            response.end(JSON.stringify({ message: "A scalar reference is already available. FA can be added to an RGB-only reference." }));
            return;
          }
          const size = Number(request.headers["content-length"]);
          let fileName = "";
          try { fileName = basename(decodeURIComponent(String(request.headers["x-file-name"] ?? ""))); } catch { /* Rejected below. */ }
          if (!(tractogram ? /\.trk$/i : /\.nii(?:\.gz)?$/i).test(fileName) || !Number.isSafeInteger(size) || size <= 0 || size > 1_000_000_000) {
            response.statusCode = 400;
            response.end(JSON.stringify({ message: tractogram ? "Select a TrackVis .trk file under 1 GB." : "Select a NIfTI image under 1 GB." }));
            return;
          }
          const web = currentOutput;
          const bundle = resolve(web, tractogram ? "native-tractograms" : fa ? "native-fa" : "native-rgb", String(Date.now()));
          try {
            mkdirSync(bundle, { recursive: true });
            const input = resolve(bundle, fileName.replace(/[^a-zA-Z0-9_.-]/g, "_"));
            const destination = createWriteStream(input, { flags: "wx" });
            rgbUploading = true;
            const stopped = watchUpload(request, destination, input, () => {
              rgbUploading = false;
              if (!response.writableEnded && !response.destroyed) { response.statusCode = 409; response.end(JSON.stringify({ message: "Stopped by user" })); }
            });
            await new Promise<void>((done, fail) => {
              destination.once("finish", done);
              destination.once("error", fail);
              destination.once("close", done);
              request.pipe(destination);
            });
            if (stopped()) return;
            if (requestGeneration !== cancellationGeneration || tasks.stopping) throw new Error("Stopped by user");
            const child = spawnTask(python, [
              resolve(projectRoot, "registration", "src", tractogram ? "prepare_native_tractogram.py" : fa ? "prepare_native_fa.py" : "prepare_native_rgb.py"),
              "--input", input, "--web", web, "--output", bundle,
            ], { cwd: projectRoot, windowsHide: true, env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" } });
            envelopeProcess = child;
            child.stdout.resume();
            child.stderr.setEncoding("utf8");
            let diagnostic = "", launchError = "";
            child.stderr.on("data", (text: string) => { diagnostic = (diagnostic + text).slice(-2000); });
            child.once("error", (error) => { launchError = error.message; });
            const code = await new Promise<number | null>((done) => child.once("close", done));
            if (code !== 0 || launchError || requestGeneration !== cancellationGeneration) throw new Error(launchError || diagnostic.trim() || "Data import interrupted.");
            const metadata = readFileSync(resolve(bundle, tractogram || fa ? "manifest.pending.json" : "manifest.json"));
            if (tractogram) renameSync(resolve(bundle, "manifest.pending.json"), resolve(bundle, "manifest.json"));
            else if (fa) {
              const attachment = JSON.parse(metadata.toString("utf8"));
              const manifest = viewerManifest();
              manifest.native.fa = attachment;
              manifest.native.window = attachment.window;
              manifest.native.range = attachment.range;
              for (const file of ["signal-envelope.glb", "signal-envelope-mask.bin", "signal-envelope.json"]) rmSync(resolve(web, file), { force: true });
              const pending = resolve(web, "manifest.json.part");
              writeFileSync(pending, JSON.stringify(manifest));
              renameSync(pending, resolve(web, "manifest.json"));
              response.end(JSON.stringify({ image: responsePayload() }));
              return;
            }
            else {
              const pointer = resolve(web, "native-rgb.json.part");
              writeFileSync(pointer, metadata);
              renameSync(pointer, resolve(web, "native-rgb.json"));
            }
            response.end(metadata);
          } catch (error) {
            if (!response.writableEnded && !response.destroyed) {
              response.statusCode = 422;
              response.end(JSON.stringify({ message: error instanceof Error ? error.message : "Data import failed." }));
            }
          } finally { rgbUploading = false; envelopeProcess = null; }
          return;
        }
        if (request.url === "/api/import/envelope" && request.method === "POST") {
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          if (!currentOutput || viewerManifest()?.import_mode !== "native") {
            response.statusCode = 409;
            response.end(JSON.stringify({ message: "Import a native scalar image first." }));
            return;
          }
          if (importingImage() || registrationProcess) {
            response.statusCode = 409;
            response.end(JSON.stringify({ message: "An image task is already running." }));
            return;
          }
          const web = currentOutput;
          const metadata = resolve(web, "signal-envelope.json");
          try {
            let currentEnvelope = false;
            try { currentEnvelope = JSON.parse(readFileSync(metadata, "utf8")).method === "signal-envelope-v2"; } catch { /* Regenerate older or incomplete envelopes. */ }
            if (!currentEnvelope || !existsSync(resolve(web, "signal-envelope.glb")) || !existsSync(resolve(web, "signal-envelope-mask.bin"))) {
              const child = spawnTask(python, [
                resolve(projectRoot, "registration", "src", "create_native_envelope.py"), "--web", web,
              ], { cwd: projectRoot, windowsHide: true, env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" } });
              envelopeProcess = child;
              child.stdout.resume();
              child.stderr.setEncoding("utf8");
              let diagnostic = "";
              child.stderr.on("data", (text: string) => { diagnostic = (diagnostic + text).slice(-2000); });
              let launchError = "";
              child.once("error", (error) => { launchError = error.message; });
              const code = await new Promise<number | null>((done) => child.once("close", done));
              if (code !== 0 || launchError) throw new Error(launchError || diagnostic.trim() || "Envelope creation interrupted.");
              if (serverClosing || requestGeneration !== cancellationGeneration) throw new Error("Stopped by user");
            }
            response.end(readFileSync(metadata));
          } catch (error) {
            response.statusCode = 422;
            response.end(JSON.stringify({ message: error instanceof Error ? error.message : "Could not create signal envelope." }));
          } finally { envelopeProcess = null; }
          return;
        }
        if (request.url === "/api/import/start" && request.method === "POST") {
          if (!spaces.canAdd()) {
            response.statusCode = 409; response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...responsePayload(), message: `The library is limited to ${MAX_NATIVE_SPACES} native spaces. Remove one before importing another.` })); return;
          }
          if (importingImage() || registrationProcess || nativeConnectivityProcess || modalityProcess || qcProcess || hemisphereProcess || modalityStatus === "uploading") {
            response.statusCode = 409;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...responsePayload(), message: "Wait for the current image task to finish before replacing the image." }));
            return;
          }
          const encodedName = request.headers["x-file-name"];
          const importMode = request.headers["x-import-mode"];
          if (importMode !== undefined && importMode !== "native" && importMode !== "allen" && importMode !== "rgb" && importMode !== "image") {
            response.statusCode = 400;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...responsePayload(), message: "Invalid import mode." }));
            return;
          }
          const requestedName = typeof encodedName === "string" ? decodeURIComponent(encodedName) : "";
          const fileName = basename(requestedName);
          const lowerName = fileName.toLocaleLowerCase();
          if (!fileName || (!lowerName.endsWith(".nii") && !lowerName.endsWith(".nii.gz"))) {
            response.statusCode = 400;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...responsePayload(), status: "failed", message: "Format attendu : .nii ou .nii.gz" }));
            return;
          }
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          const extension = lowerName.endsWith(".nii.gz") ? ".nii.gz" : extname(fileName);
          const stem = fileName.slice(0, -extension.length).replace(/[^a-zA-Z0-9_-]+/g, "-");
          const job = resolve(importsRoot, `${stem || "image"}-${stamp}`);
          const input = resolve(job, `input${extension}`);
          const output = resolve(job, "web");
          mkdirSync(job, { recursive: true });
          const previousFileName = state.fileName;
          state = {
            status: "uploading",
            startedAt: new Date().toISOString(),
            finishedAt: null,
            message: "Import de l'image",
            logTail: [],
            fileName,
          };
          const destination = createWriteStream(input, { flags: "wx" });
          const uploadStopped = watchUpload(request, destination, input, () => {
            state = { ...state, status: "failed", finishedAt: new Date().toISOString(), message: "Stopped by user", fileName: currentOutput ? previousFileName : fileName };
            if (!response.writableEnded && !response.destroyed) { response.statusCode = 409; response.end(JSON.stringify(responsePayload())); }
          });
          request.pipe(destination);
          destination.on("finish", () => {
            if (uploadStopped()) return;
            start(input, output, fileName, previousFileName, importMode === "native" || importMode === "rgb", importMode === "image");
            response.statusCode = state.status === "failed" ? 500 : 202;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify(responsePayload()));
          });
          destination.on("error", (error) => {
            state = { ...state, status: "failed", finishedAt: new Date().toISOString(), message: error.message };
            if (!response.headersSent) {
              response.statusCode = 500;
              response.setHeader("Content-Type", "application/json; charset=utf-8");
              response.end(JSON.stringify(responsePayload()));
            }
          });
          return;
        }
        if (request.url === "/api/import/current" && request.method === "DELETE") {
          if (importingImage() || registrationProcess || nativeConnectivityProcess || modalityProcess || qcProcess || hemisphereProcess || modalityStatus === "uploading" || nativeRegionsBusy() || (currentOutput && measurements.inUse(resolve(currentOutput, "..")))) {
            response.statusCode = 409;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ ...responsePayload(), message: "Wait for the current image task to finish before removing the image." }));
            return;
          }
          if (currentOutput) {
            const job = resolve(currentOutput, "..");
            const importsPrefix = `${resolve(importsRoot).toLocaleLowerCase()}${sep}`;
            if (!job.toLocaleLowerCase().startsWith(importsPrefix)) {
              response.statusCode = 400;
              response.setHeader("Content-Type", "application/json; charset=utf-8");
              response.end(JSON.stringify({ ...responsePayload(), message: "Chemin d'import invalide" }));
              return;
            }
            maintenanceMessage = "Data removal in progress. Please retry.";
            try {
              await stopNativeRegionWorker();
              rmSync(job, { recursive: true, force: true });
            } catch (error) {
              response.statusCode = 500;
              response.setHeader("Content-Type", "application/json; charset=utf-8");
              response.end(JSON.stringify({ ...responsePayload(), message: error instanceof Error ? error.message : "Could not remove the image." }));
              return;
            } finally { maintenanceMessage = ""; }
          }
          currentOutput = null;
          clearSubjectResults();
          state = {
            status: "idle",
            startedAt: null,
            finishedAt: null,
            message: "Sélectionnez une image NIfTI",
            logTail: [],
            fileName: null,
          };
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          const remaining = spaces.list()[0];
          spaces.setActive(remaining?.id ?? null);
          if (remaining) { restoreLatestImport(); restoreLatestRegistration(); restoreLatestConnectivity(remaining.experimentId); }
          response.end(JSON.stringify(responsePayload()));
          return;
        }
        if (request.url?.startsWith("/api/allen-registration/qc/") && request.method === "GET") {
          const asset = new URL(request.url, "http://localhost").pathname.slice("/api/allen-registration/qc/".length);
          if (!currentOutput || !publishedRegistration || !/^(coronal|sagittal|axial)\/(coronal|sagittal|axial)-\d{3,4}\.webp$/.test(asset)) {
            response.statusCode = 404;
            response.end("QC indisponible");
            return;
          }
          const registration = resolve(currentOutput, "..", "registration");
          if (registrationProcess || process || state.status === "uploading") {
            response.statusCode = 409;
            response.end("Traitement en cours");
            return;
          }
          const sources = ["allen_template_in_input_space.nii.gz", "allen_labels_in_input_space.nii.gz", "input_brain_extracted.nii.gz"]
            .map((name) => resolve(registration, name));
          if (sources.some((path) => !existsSync(path))) {
            response.statusCode = 404;
            response.end("Recalage Allen requis");
            return;
          }
          const readyKey = registration + sources.map((path) => `${statSync(path).mtimeMs}:${statSync(path).size}`).join("|");
          if (qcReadyKey !== readyKey && !qcJob) {
            const script = resolve(projectRoot, "registration", "src", "export_registration_qc.py");
            qcJob = new Promise<boolean>((done) => {
              const child = spawnTask(python, [script, "--registration", registration], {
                cwd: projectRoot, windowsHide: true,
                env: { ...processEnv, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
              });
              qcProcess = child;
              child.stdout.resume();
              child.stderr.resume();
              let timeout: ReturnType<typeof setTimeout> | undefined;
              const startTimeout = () => { timeout = setTimeout(() => child.kill(), 120_000); };
              if (tasks.queueStatus?.() && !child.pid) child.once("spawn", startTimeout);
              else startTimeout();
              const finish = (success: boolean) => { clearTimeout(timeout); done(success); };
              child.once("error", () => finish(false));
              child.once("close", (code) => finish(code === 0));
            }).then((success) => {
              if (success) qcReadyKey = readyKey;
              return success;
            }).finally(() => { qcProcess = null; qcJob = null; });
          }
          const success = qcReadyKey === readyKey || await qcJob;
          const path = resolve(registration, "qc-web", asset);
          if (!success || !existsSync(path)) {
            response.statusCode = success ? 404 : 500;
            response.end("Impossible de preparer Allen recale pour la verification");
            return;
          }
          response.setHeader("Content-Type", "image/webp");
          response.setHeader("Cache-Control", "no-store");
          response.end(readFileSync(path));
          return;
        }
        if (request.url?.startsWith("/api/allen-registration/viewer/") && request.method === "GET") {
          if (!currentOutput || !publishedRegistration) {
            response.statusCode = 404;
            response.end("Annotations indisponibles");
            return;
          }
          const pathname = new URL(request.url, "http://localhost").pathname;
          const asset = pathname.slice("/api/allen-registration/viewer/".length);
          const valid = /^(?:masks|outlines)\/(coronal|sagittal|axial)\/(coronal|sagittal|axial)-\d{3,4}\.(?:png|webp)$/.test(asset)
            || /^native-(?:labels|template|affine)\.bin$/.test(asset)
            || /^(?:detailed-masks|detailed-outlines)\/(coronal|sagittal|axial)\/(coronal|sagittal|axial)-\d{3,4}\.(?:png|webp)$/.test(asset)
            || /^(?:regions|detailed-regions)\/\d+(?:-(?:left|right))?\.glb$/.test(asset);
          const path = resolve(currentOutput, "..", "registration", "native-web", asset);
          const detailedRegion = asset.match(/^detailed-regions\/(\d+)(?:-(left|right))?\.glb$/);
          if (detailedRegion?.[2] && !await ensureNativeHemispheres(resolve(currentOutput, "..", "registration"))) {
            response.statusCode = 503; response.end("Hemisphere projection unavailable."); return;
          }
          if (valid && detailedRegion && !existsSync(path)) {
            const labels = resolve(currentOutput, "..", "registration", "allen_labels_in_input_space.nii.gz");
            const volumeCache = resolve(currentOutput, "..", "registration", "native-web", "detailed-labels.npy");
            if (existsSync(labels) && existsSync(volumeCache) && existsSync(nativeRegionWorkerScript)) {
              await ensureNativeRegionMesh(labels, volumeCache, detailedRegion[1] + (detailedRegion[2] ? ':' + detailedRegion[2] : ''), path);
            }
          }
          if (!valid || !existsSync(path)) {
            response.statusCode = 404;
            response.end("Annotation indisponible");
            return;
          }
          response.setHeader(
            "Content-Type",
            asset.endsWith(".bin") ? "application/octet-stream" : asset.endsWith(".glb")
              ? "model/gltf-binary"
              : asset.endsWith(".png")
                ? "image/png"
                : "image/webp",
          );
          response.setHeader("Cache-Control", "no-store");
          response.end(readFileSync(path));
          return;
        }
        if (request.url?.startsWith("/api/import/viewer/") && request.method === "GET") {
          if (!currentOutput) {
            response.statusCode = 404;
            response.end("Visualisation indisponible");
            return;
          }
          const pathname = new URL(request.url, "http://localhost").pathname;
          const asset = pathname.slice("/api/import/viewer/".length);
          if (asset === "native-rgb.bin") {
            try {
              const metadata = JSON.parse(readFileSync(resolve(currentOutput, "native-rgb.json"), "utf8"));
              if (!/^native-rgb\/\d+\/volume\.bin$/.test(metadata.path)) throw new Error("Invalid RGB path.");
              response.setHeader("Content-Type", "application/octet-stream");
              response.setHeader("Cache-Control", "no-store");
              response.end(readFileSync(resolve(currentOutput, metadata.path)));
            } catch { response.statusCode = 404; response.end("RGB unavailable."); }
            return;
          }
          const valid = asset === "subject.glb" || asset === "native-volume.bin" || asset === "signal-envelope.glb" || asset === "signal-envelope-mask.bin" || /^(?:slices(?:-3d)?|mask-outline)\/(coronal|sagittal|axial)\/(coronal|sagittal|axial)-\d{3,4}\.webp$/.test(asset);
          const faPath = asset === "native-volume.bin" ? viewerManifest()?.native?.fa?.path : undefined;
          if (faPath && !/^native-fa\/\d+\/volume\.bin$/.test(faPath)) { response.statusCode = 404; response.end("FA unavailable."); return; }
          const maskedAsset = asset === "subject.glb" || asset.startsWith("slices-3d/") || asset.startsWith("mask-outline/");
          const path = maskedAsset && maskAssets() ? resolve(maskAssets()!, "web", asset) : resolve(currentOutput, faPath ?? asset);
          if (!valid || !existsSync(path)) {
            response.statusCode = 404;
            response.end("Ressource indisponible");
            return;
          }
          response.setHeader("Content-Type", asset.endsWith(".glb") ? "model/gltf-binary" : asset.endsWith(".bin") ? "application/octet-stream" : "image/webp");
          response.setHeader("Cache-Control", "no-store");
          response.end(readFileSync(path));
          return;
        }
        if (request.url?.startsWith("/api/connectivity/viewer/") && request.method === "GET") {
          const url = new URL(request.url, "http://localhost");
          const experimentId = url.searchParams.has("experiment")
            ? Number(url.searchParams.get("experiment")) : connectivityState.experimentId;
          if (!experimentId || !Number.isSafeInteger(experimentId) || experimentId <= 0) {
            response.statusCode = 404;
            response.end("Carte de connectivité indisponible");
            return;
          }
          const pathname = url.pathname;
          const asset = pathname.slice("/api/connectivity/viewer/".length);
          const valid =
            /^overlays\/(projection|injection)\/(coronal|sagittal|axial)\/(coronal|sagittal|axial)-\d{3,4}\.(?:webp|png)$/.test(asset) ||
            /^point-clouds\/(projection|injection)\.bin$/.test(asset) ||
            /^volumes\/(projection|injection)\.bin$/.test(asset);
          const web = resolve(connectivityRoot, String(experimentId), "web");
          const path = resolve(web, asset);
          if (!valid || !existsSync(path) || !(web === currentConnectivityOutput
            ? existsSync(resolve(web, "manifest.json")) : readyExperiment(connectivityRoot, experimentId))) {
            response.statusCode = 404;
            response.end("Carte de connectivité indisponible");
            return;
          }
          response.setHeader(
            "Content-Type",
            asset.endsWith(".bin") ? "application/octet-stream" : asset.endsWith(".png") ? "image/png" : "image/webp",
          );
          response.setHeader("Cache-Control", "no-store");
          response.end(readFileSync(path));
          return;
        }
        if (request.url?.startsWith("/api/connectivity/native-viewer/") && request.method === "GET") {
          const url = new URL(request.url, "http://localhost");
          const experimentId = url.searchParams.has("experiment")
            ? Number(url.searchParams.get("experiment")) : connectivityState.experimentId;
          if (!currentOutput || !publishedRegistration || !experimentId || !Number.isSafeInteger(experimentId) || experimentId <= 0) {
            response.statusCode = 404;
            response.end("Connectivité native indisponible");
            return;
          }
          const pathname = url.pathname;
          const asset = pathname.slice("/api/connectivity/native-viewer/".length);
          const valid = /^overlays\/(projection|injection)\/(coronal|sagittal|axial)\/(coronal|sagittal|axial)-\d{3,4}\.(?:webp|png)$/.test(asset)
            || /^volumes\/(projection|injection)\.bin$/.test(asset);
          const output = resolve(currentOutput, "..", "registration", "native-connectivity", String(experimentId), "web");
          const path = resolve(output, asset);
          if (!valid || !existsSync(resolve(output, "manifest.json")) || !existsSync(path)) {
            response.statusCode = 404;
            response.end("Connectivité native indisponible");
            return;
          }
          response.setHeader("Content-Type", asset.endsWith(".bin") ? "application/octet-stream" : asset.endsWith(".png") ? "image/png" : "image/webp");
          response.setHeader("Cache-Control", "no-store");
          response.end(readFileSync(path));
          return;
        }
        next();
    },
  };
}

