import { useEffect, useRef, useState } from "react";
import { WorkflowStatus } from "./ImageWorkflow";
import { meshTimingLog, normalizeMeshStage, meshEpochs, validateMeshBatch, type MeshTimings, type MeshEpoch, type MeshEpochResult } from "./dissectionImport";
import { uploadFile } from "./uploadFile";
import type { TaskProgress } from "./taskProgress";
import { describeTaskFailure } from "./taskFailure";
import { X } from "lucide-react";

type ImportState = { id: string | null; status: "idle" | "uploading" | "running" | "completed" | "failed"; message: string; logTail: string[]; progress?: TaskProgress | null; timings?: MeshTimings; stage?: string; existingStages?: string[]; epochs?: MeshEpochResult[]; mode?: "closure"; specimen?: BradiphoSpecimenId };
const initial: ImportState = { id: null, status: "idle", message: "", logTail: [] };
export default function DissectionImportPanel({ disabled, onClose, onOpen, onStop }: {
  disabled: boolean; onClose: () => void; onOpen: (stage?: string, specimen?: BradiphoSpecimenId) => Promise<void>; onStop: () => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [epochs, setEpochs] = useState<MeshEpoch[]>([]);
  const [visualClosure, setVisualClosure] = useState(true);
  const [completedEpochs, setCompletedEpochs] = useState<string[]>([]);
  const [existingStages, setExistingStages] = useState<string[]>([]);
  const [state, setState] = useState<ImportState>(initial);
  const [transfer, setTransfer] = useState<TaskProgress | null>(null);
  const [error, setError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [checkingStatus, setCheckingStatus] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const selectionChanged = useRef(false);
  const busy = state.status === "uploading" || state.status === "running";
  const completedEpoch = (epoch: MeshEpoch) => completedEpochs.includes(`${epoch.mesh}:${normalizeMeshStage(epoch.stage)}`)
    || state.epochs?.some((result) => result.mesh === epoch.mesh && result.stage === normalizeMeshStage(epoch.stage) && result.status === "completed");
  const pendingEpochs = epochs.filter((epoch) => !completedEpoch(epoch));
  const pendingNames = new Set(pendingEpochs.map((epoch) => epoch.mesh));
  const pendingFiles = files.filter((file) => pendingNames.has(file.name) || (!/\.(obj|glb)$/i.test(file.name) && pendingEpochs.some((epoch) => /\.obj$/i.test(epoch.mesh))));
  const validation = files.length && pendingEpochs.length ? validateMeshBatch(pendingFiles, pendingEpochs, existingStages)
    : files.length && !epochs.length ? "Choose at least one OBJ or GLB mesh." : "";
  const removeSelectedFile = (name: string) => {
    if (busy || disabled) return;
    setFiles((previous) => previous.filter((file) => file.name !== name));
    setEpochs((previous) => previous.filter((epoch) => epoch.mesh !== name));
  };
  useEffect(() => {
    const completed = state.epochs?.filter((epoch) => epoch.status === "completed").map((epoch) => `${epoch.mesh}:${epoch.stage}`) ?? [];
    if (completed.length) setCompletedEpochs((previous) => [...new Set([...previous, ...completed])]);
  }, [state.epochs]);
  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/dissection/import/status", { signal: abort.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}: Could not read import status.`);
      const remote = await response.json() as ImportState;
      if (response.ok && !abort.signal.aborted) {
        setExistingStages(remote.existingStages ?? []);
        if (!controller.current && !selectionChanged.current) setState(remote);
      }
    }).catch((failure) => { if (!abort.signal.aborted) setConnectionError(String(failure)); });
    return () => abort.abort();
  }, []);
  useEffect(() => {
    if (!busy || !state.id) return;
    const abort = new AbortController();
    const timer = window.setInterval(() => {
      void fetch("/api/dissection/import/status", { signal: abort.signal, cache: "no-store" }).then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}: Could not read import status.`);
        if (!abort.signal.aborted) {
          const remote = await response.json() as ImportState;
          setState(remote); setExistingStages(remote.existingStages ?? []);
          setConnectionError("");
        }
      }).catch((failure) => { if (!abort.signal.aborted) setConnectionError(String(failure)); });
    }, 1000);
    return () => { abort.abort(); window.clearInterval(timer); };
  }, [busy, state.id]);
  const checkStatus = async () => {
    setCheckingStatus(true);
    try {
      const response = await fetch("/api/dissection/import/status", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}: Could not read import status.`);
      const remote = await response.json() as ImportState;
      setExistingStages(remote.existingStages ?? []);
      if (remote.id && (state.id ? remote.id === state.id : !selectionChanged.current || remote.status === "running" || remote.status === "uploading")) setState(remote);
      setConnectionError("");
    } catch (failure) { setConnectionError(String(failure)); }
    finally { setCheckingStatus(false); }
  };
  const start = async () => {
    if (busy || disabled || !pendingEpochs.length || validation) return;
    setError(""); setConnectionError(""); setState({ ...initial, status: "uploading", message: "Uploading mesh files" });
    const abort = new AbortController(); controller.current = abort;
    const total = pendingFiles.reduce((sum, file) => sum + file.size, 0);
    try {
      const begin = await fetch("/api/dissection/import/begin", { method: "POST", signal: abort.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visualClosure, epochs: pendingEpochs.map((epoch) => ({ ...epoch, stage: normalizeMeshStage(epoch.stage)! })), files: pendingFiles.map(({ name, size }) => ({ name, size })) }) });
      const job = await begin.json() as ImportState;
      setExistingStages(job.existingStages ?? []);
      if (!begin.ok || !job.id) throw new Error(job.message || "Could not begin import.");
      setState(job);
      let completed = 0;
      for (let index = 0; index < pendingFiles.length; index++) {
        const response = await uploadFile(`/api/dissection/import/${job.id}/files/${index}`, pendingFiles[index], {}, (value) => {
          setTransfer({ label: "Uploading mesh files", unit: "bytes", completed: completed + (value?.completed ?? 0), total });
        }, abort.signal);
        const result = await response.json() as ImportState;
        if (!response.ok) throw new Error(result.message || "File upload failed.");
        completed += pendingFiles[index].size;
        setTransfer({ label: "Uploading mesh files", unit: "bytes", completed, total });
      }
      const response = await fetch(`/api/dissection/import/${job.id}/prepare`, { method: "POST", signal: abort.signal });
      const result = await response.json() as ImportState;
      if (!response.ok) throw new Error(result.message || "Preparation failed.");
      setState(result);
    } catch (failure) {
      setState((previous) => ({ ...previous, status: "failed", message: abort.signal.aborted ? "Stopped by user" : failure instanceof Error ? failure.message : "Mesh import failed." }));
      if (!abort.signal.aborted && describeTaskFailure(String(failure)).kind === "connection") setConnectionError(String(failure));
    } finally { controller.current = null; setTransfer(null); }
  };
  return <>
    <div className="registration-dialog-body">
      <p className="dissection-import-warning"><strong>For OBJ files, also select the matching MTL and texture files.</strong></p>
      <p>Import self-contained GLBs directly, or OBJ bundles for automatic conversion to GLB. Epochs are prepared one at a time.</p>
      <label className="dissection-closure-option" title="Separate cosmetic caps, not reconstructed anatomical tissue. Adds preparation time; inspect the result."><input type="checkbox" checked={visualClosure} disabled={busy || disabled} onChange={(event) => setVisualClosure(event.currentTarget.checked)} />Prepare visual closure</label>
      <label className="registration-file-picker" data-tour="dissection-files">
        <input type="file" multiple accept=".obj,.mtl,.jpg,.jpeg,.png,.glb" aria-label="Dissection mesh files" disabled={busy || disabled}
          onClick={(event) => { event.currentTarget.value = ""; }} onChange={(event) => {
            selectionChanged.current = true;
            const selected = Array.from(event.currentTarget.files ?? []);
            setFiles(selected); setEpochs(meshEpochs(selected)); setCompletedEpochs([]); setError(""); setState(initial);
          }} />
        <span>Choose files</span><small>One or more GLBs, or OBJ + MTL + JPG / PNG</small>
      </label>
      {epochs.length > 0 && <div className="dissection-epoch-list">{epochs.map((epoch, index) => <div key={epoch.mesh} className="dissection-stage-field">
        <span title={epoch.mesh}>{epoch.mesh}</span><label className="dissection-epoch-input"><span>Epoch</span><input aria-label={epochs.length === 1 ? "Dissection epoch" : `Epoch for ${epoch.mesh}`} type="text" maxLength={3} placeholder="08 or 08b"
          value={epoch.stage} disabled={busy || disabled || Boolean(completedEpoch(epoch))}
          onChange={(event) => { const stage = event.currentTarget.value; setEpochs((previous) => previous.map((entry, i) => i === index ? { ...entry, stage } : entry)); }}
          onBlur={() => setEpochs((previous) => previous.map((entry, i) => i === index ? { ...entry, stage: normalizeMeshStage(entry.stage) ?? entry.stage } : entry))} /></label>
        <button type="button" className="dissection-selection-remove" aria-label={`Remove ${epoch.mesh} from selection`} title="Remove from selection only" disabled={busy || disabled} onClick={() => removeSelectedFile(epoch.mesh)}><X size={12} aria-hidden="true" /></button>
      </div>)}</div>}
      {files.some((file) => !/\.(obj|glb)$/i.test(file.name)) && <ul className="dissection-import-files">{files.filter((file) => !/\.(obj|glb)$/i.test(file.name)).map((file) => <li key={file.name}><span>{file.name}</span><small>{(file.size / 1e6).toFixed(1)} MB</small><button type="button" className="dissection-selection-remove" aria-label={`Remove ${file.name} from selection`} title="Remove from selection only" disabled={busy || disabled} onClick={() => removeSelectedFile(file.name)}><X size={12} aria-hidden="true" /></button></li>)}</ul>}
      {validation && <p role="alert" className="registration-error">{validation}</p>}
      {state.epochs && <ul className="dissection-batch-status" aria-label="Epoch import progress">{state.epochs.map((epoch) => <li key={epoch.mesh}><span>Epoch {epoch.stage}</span><span>{epoch.status === "pending" ? "Queued" : epoch.status === "running" ? "Preparing" : epoch.status === "completed" ? "Ready" : "Failed"}</span></li>)}</ul>}
      {error && <WorkflowStatus status="failed" title="Could not open dissection" message={error} />}
      {connectionError && <div className="import-connection-warning" role="status">
        <p>Import status is unavailable.{busy ? " Preparation may still be running." : " Check the server before retrying an import."}</p>
        <button type="button" className="workflow-text-action" disabled={checkingStatus} onClick={() => void checkStatus()}>{checkingStatus ? "Checking…" : "Check status"}</button>
        <details className="workflow-logs"><summary>Technical log</summary><pre>{connectionError}</pre></details>
      </div>}
      <WorkflowStatus status={state.status} title={state.mode === "closure" ? state.status === "completed" ? "Visual closure ready for review" : "Preparing visual closure" : state.status === "completed" ? "Dissection surface ready" : state.status === "failed" ? "Dissection import interrupted" : busy ? "Preparing dissection surface" : "Choose a mesh"}
        message={state.message} logs={[...state.logTail, ...meshTimingLog(state.timings)]} progress={transfer ?? state.progress}
        onStop={() => { controller.current?.abort(); onStop(); }} />
    </div>
    <footer className="registration-dialog-actions">
      {(state.status === "completed" || state.epochs?.some((epoch) => epoch.status === "completed")) && <button type="button" onClick={() => { void onOpen(state.epochs?.filter((epoch) => epoch.status === "completed").at(-1)?.stage ?? state.stage, state.specimen).catch((failure) => setError(failure instanceof Error ? failure.message : "Could not open dissection.")); }}>Open dissection</button>}
      <button type="button" onClick={onClose}>{busy ? "Continue in background" : "Close"}</button>
      <button type="button" className="is-primary" disabled={busy || disabled || Boolean(connectionError) || !files.length || !pendingEpochs.length || Boolean(validation)} onClick={() => void start()}>{state.status === "failed" ? "Retry import" : epochs.length > 1 ? "Import epochs" : "Import mesh"}</button>
    </footer>
  </>;
}
import type { BradiphoSpecimenId } from "./bradiphoSpecimens";
