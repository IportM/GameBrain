import { WorkflowStatus } from "./ImageWorkflow";
import type { TaskProgress } from "./taskProgress";
import { ArrowLeft, RotateCcw } from "lucide-react";
import { useNativeAttachments } from "./useNativeAttachments";

export default function AddNativeDataDialog({ reference, file, busy, stopping, error, progress, onFile, onAdd, onClose, onStop, kind = "rgb", onKind, onBack, faSource }: {
  reference: string; file: File | null; busy: boolean; stopping: boolean; error: string; progress: TaskProgress | null;
  onFile: (file: File | null) => void; onAdd: () => void; onClose: () => void; onStop: () => void;
  kind?: "rgb" | "tractogram" | "fa"; onKind?: (kind: "rgb" | "tractogram" | "fa") => void; onBack?: () => void; faSource?: string;
}) {
  const tract = kind === "tractogram";
  const fa = kind === "fa";
  const imageLabel = fa ? "FA image" : "RGB image";
  const fileTypeError = file && !(tract ? /\.trk$/i : /\.nii(?:\.gz)?$/i).test(file.name)
    ? tract ? "Choose a .trk file or change the data type." : "Choose a .nii or .nii.gz file or change the data type." : "";
  const { items, error: libraryError, loading, reload } = useNativeAttachments(true, faSource);
  return <div className="registration-overlay" role="presentation">
    <section className="registration-dialog" role="dialog" aria-modal="true" aria-labelledby="add-data-title">
      <header className="registration-dialog-header">
        <h2 id="add-data-title">Add data</h2>
        <button type="button" className="dialog-close" aria-label="Close" onClick={onClose}>×</button>
      </header>
      <div className="registration-dialog-body">
        {onBack && <button type="button" className="workflow-text-action" onClick={onBack}><ArrowLeft size={14} />My data</button>}
        <div className="registration-dataset"><div><span>Reference image</span><strong>{reference}</strong></div></div>
        <p className="modality-alignment">Data from the same subject and session are assumed to be already aligned. No anatomical registration is performed.</p>
        {libraryError && <div role="alert" className="native-envelope-error"><p>{libraryError}</p><button type="button" disabled={loading} onClick={reload}><RotateCcw size={14} />Retry list</button></div>}
        {items.length > 0 && <details className="native-associated-files"><summary>Attached data ({items.length})</summary>
          <ul>{items.map((item) => <li key={item.id}>{item.name}</li>)}</ul></details>}
        {onKind && <label className="import-image-type"><span>Data type</span>
          <select data-tour="attached-data-type" value={kind} disabled={busy} onChange={(event) => onKind(event.currentTarget.value as "rgb" | "tractogram" | "fa")}>
            <option value="rgb">RGB image</option><option value="fa">FA image</option><option value="tractogram">Tractogram (.trk)</option>
          </select></label>}
        <label className="registration-file-picker">
          <input type="file" aria-label={tract ? "Tractogram to add" : `${imageLabel} to add`} accept={tract ? ".trk" : ".nii,.nii.gz,application/gzip"} disabled={busy}
            onClick={(event) => { event.currentTarget.value = ""; }}
            onChange={(event) => onFile(event.currentTarget.files?.[0] ?? null)} />
          <span>{file ? tract ? "Change tractogram" : `Change ${imageLabel}` : tract ? "Choose tractogram" : `Choose ${imageLabel}`}</span><small>{tract ? ".trk" : ".nii or .nii.gz"}</small>
        </label>
        {file && <div className="registration-dataset"><div><strong>{file.name}</strong><span>{(file.size / 1024 / 1024).toFixed(1)} MB · {tract ? "TrackVis" : fa ? "NIfTI FA" : "NIfTI RGB"}</span></div></div>}
        <WorkflowStatus status={busy ? "running" : error || fileTypeError ? "failed" : "idle"}
          title={busy ? tract ? "Adding tractogram" : `Adding ${imageLabel}` : error ? "Data import interrupted" : fileTypeError ? "File type does not match" : file ? "Data ready to add" : tract ? "Choose a tractogram" : `Choose ${fa ? "an FA" : "an RGB"} image`}
          message={error || fileTypeError} logs={[]} progress={progress} onStop={onStop} stopping={stopping} />
      </div>
      <footer className="registration-dialog-actions">
        <button type="button" onClick={onClose}>{busy ? "Continue in background" : "Close"}</button>
        <button type="button" className="is-primary" disabled={!file || busy || Boolean(fileTypeError)} onClick={() => {
          const exists = items.some((item) => item.kind === (fa ? "FA" : "RGB"));
          if (!tract && (exists || loading || libraryError) && !window.confirm(exists
            ? `Replace the attached ${fa ? "FA" : "RGB"} image?`
            : `Add this ${fa ? "FA" : "RGB"} image? Any existing attached ${fa ? "FA" : "RGB"} image will be replaced.`)) return;
          onAdd();
        }}>{tract ? "Add tractogram" : fa ? "Add FA" : "Add RGB"}</button>
      </footer>
    </section>
  </div>;
}
