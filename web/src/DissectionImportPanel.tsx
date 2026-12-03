import { useEffect, useRef, useState } from "react";
import { WorkflowStatus } from "./ImageWorkflow";
import { meshTimingLog, normalizeMeshStage, suggestedMeshStage, validateMeshFiles, type MeshTimings } from "./dissectionImport";
import { uploadFile } from "./uploadFile";
import type { TaskProgress } from "./taskProgress";
import { describeTaskFailure } from "./taskFailure";

type ImportState = { id: string | null; status: "idle" | "uploading" | "running" | "completed" | "failed"; message: string; logTail: string[]; progress?: TaskProgress | null; timings?: MeshTimings; stage?: string; existingStages?: string[] };
const initial: ImportState = { id: null, status: "idle", message: "", logTail: [] };
export default function DissectionImportPanel({ disabled, onClose, onOpen, onStop }: {
  disabled: boolean; onClose: () => void; onOpen: (stage?: string) => Promise<void>; onStop: () => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [stage, setStage] = useState("");
  const [existingStages, setExistingStages] = useState<string[]>([]);
  const [state, setState] = useState<ImportState>(initial);
  const [transfer, setTransfer] = useState<TaskProgress | null>(null);
  const [error, setError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [checkingStatus, setCheckingStatus] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const selectionChanged = useRef(false);
  const busy = state.status === "uploading" || state.status === "running";
  const validation = files.length ? validateMeshFiles(files) : "";
  const normalizedStage = normalizeMeshStage(stage);
  const stageError = files.length && !validation ? !normalizedStage
    ? "Enter a stage from 01 to 99, optionally followed by one letter (e.g. 08b)."
    : existingStages.includes(normalizedStage) ? `Stage ${normalizedStage} already exists. Choose another stage.` : "" : "";
  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/dissection/import/status", { signal: abort.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}: Could not read import status.`);
      const remote = await response.json() as ImportState;
      if (response.ok && !abort.signal.aborted) {
        setExistingStages(remote.existingStages ?? []);
        if (!controller.current && !selectionChanged.current) { setState(remote); setStage(remote.stage ?? ""); }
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
  useEffect(() => { if (state.status === "completed") setFiles([]); }, [state.status]);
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
    if (busy || disabled || validateMeshFiles(files) || !normalizedStage || stageError) return;
    setError(""); setConnectionError(""); setState({ ...initial, status: "uploading", message: "Uploading mesh files" });
    const abort = new AbortController(); controller.current = abort;
    const total = files.reduce((sum, file) => sum + file.size, 0);
    try {
      const begin = await fetch("/api/dissection/import/begin", { method: "POST", signal: abort.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stage: normalizedStage, files: files.map(({ name, size }) => ({ name, size })) }) });
      const job = await begin.json() as ImportState;
      setExistingStages(job.existingStages ?? []);
      if (!begin.ok || !job.id) throw new Error(job.message || "Could not begin import.");
      setState(job);
      let completed = 0;
      for (let index = 0; index < files.length; index++) {
        const response = await uploadFile(`/api/dissection/import/${job.id}/files/${index}`, files[index], {}, (value) => {
          setTransfer({ label: "Uploading mesh files", unit: "bytes", completed: completed + (value?.completed ?? 0), total });
        }, abort.signal);
        const result = await response.json() as ImportState;
        if (!response.ok) throw new Error(result.message || "File upload failed.");
        completed += files[index].size;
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
      <label className="registration-file-picker">
        <input type="file" multiple accept=".obj,.mtl,.jpg,.jpeg,.png,.glb" aria-label="Dissection mesh files" disabled={busy || disabled}
          onClick={(event) => { event.currentTarget.value = ""; }} onChange={(event) => {
            selectionChanged.current = true;
            const selected = Array.from(event.currentTarget.files ?? []);
            setFiles(selected); setStage(suggestedMeshStage(selected)); setError(""); setState(initial);
          }} />
        <span>Choose files</span><small>OBJ + MTL + JPG / PNG, or one GLB</small>
      </label>
      <label className="dissection-stage-field"><span>Stage</span><input aria-label="Dissection stage" type="text" maxLength={3} placeholder="08 or 08b"
        value={stage} disabled={busy || disabled} aria-invalid={Boolean(stageError)} aria-describedby={stageError ? "dissection-stage-error" : undefined}
        onChange={(event) => setStage(event.currentTarget.value)} onBlur={() => { if (normalizedStage) setStage(normalizedStage); }} /></label>
      {files.length > 0 && <ul className="dissection-import-files">{files.map((file, index) => <li key={`${file.name}:${index}`}><span>{file.name}</span><small>{(file.size / 1e6).toFixed(1)} MB</small></li>)}</ul>}
      {validation && <p role="alert" className="registration-error">{validation}</p>}
      {stageError && <p id="dissection-stage-error" role="alert" className="registration-error">{stageError}</p>}
      {error && <WorkflowStatus status="failed" title="Could not open dissection" message={error} />}
      {connectionError && <div className="import-connection-warning" role="status">
        <p>Import status is unavailable.{busy ? " Preparation may still be running." : " Check the server before retrying an import."}</p>
        <button type="button" className="workflow-text-action" disabled={checkingStatus} onClick={() => void checkStatus()}>{checkingStatus ? "Checking…" : "Check status"}</button>
        <details className="workflow-logs"><summary>Technical log</summary><pre>{connectionError}</pre></details>
      </div>}
      <WorkflowStatus status={state.status} title={state.status === "completed" ? "Dissection surface ready" : state.status === "failed" ? "Dissection import interrupted" : busy ? "Preparing dissection surface" : "Choose a mesh"}
        message={state.message} logs={[...state.logTail, ...meshTimingLog(state.timings)]} progress={transfer ?? state.progress}
        onStop={() => { controller.current?.abort(); onStop(); }} />
    </div>
    <footer className="registration-dialog-actions">
      {state.status === "completed" && <button type="button" onClick={() => { void onOpen(state.stage).catch((failure) => setError(failure instanceof Error ? failure.message : "Could not open dissection.")); }}>Open dissection</button>}
      <button type="button" onClick={onClose}>{busy ? "Continue in background" : "Close"}</button>
      <button type="button" className="is-primary" disabled={busy || disabled || Boolean(connectionError) || !files.length || Boolean(validation) || Boolean(stageError)} onClick={() => void start()}>{state.status === "failed" ? "Retry import" : "Import mesh"}</button>
    </footer>
  </>;
}
