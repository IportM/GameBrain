import { WorkflowStatus } from "./ImageWorkflow";
import type { TaskProgress } from "./taskProgress";
import { useEffect, useState } from "react";
import NativeDataNavigation from "./NativeDataNavigation";

export default function AddNativeDataDialog({ reference, file, busy, stopping, error, progress, onFile, onAdd, onClose, onStop, kind = "rgb", onKind, onImage }: {
  reference: string; file: File | null; busy: boolean; stopping: boolean; error: string; progress: TaskProgress | null;
  onFile: (file: File | null) => void; onAdd: () => void; onClose: () => void; onStop: () => void;
  kind?: "rgb" | "tractogram" | "fa"; onKind?: (kind: "rgb" | "tractogram" | "fa") => void; onImage?: () => void;
}) {
  const tract = kind === "tractogram";
  const fa = kind === "fa";
  const imageLabel = fa ? "FA image" : "RGB image";
  const fileTypeError = file && !(tract ? /\.trk$/i : /\.nii(?:\.gz)?$/i).test(file.name)
    ? tract ? "Choose a .trk file or change the data type." : "Choose a .nii or .nii.gz file or change the data type." : "";
  const [files, setFiles] = useState<string[]>([]);
  const [libraryError, setLibraryError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      fetch("/api/import/rgb/status", { signal: controller.signal }).then((r) => r.json()),
      fetch("/api/import/tractograms", { signal: controller.signal }).then((r) => r.json()),
      fetch("/api/import/status", { signal: controller.signal }).then((r) => r.json()),
    ]).then(([rgb, tracts, image]) => {
      if (!controller.signal.aborted) setFiles([
        ...(rgb.rgb ? [rgb.rgb.source_file] : []),
        ...(image.viewerManifest?.native?.fa ? [image.viewerManifest.native.fa.source_file] : []),
        ...(tracts.results ?? []).map((entry: { source_file: string }) => entry.source_file),
      ]);
    }).catch(() => { if (!controller.signal.aborted) setLibraryError("Could not list attached data."); });
    return () => controller.abort();
  }, []);
  return <div className="registration-overlay" role="presentation">
    <section className="registration-dialog" role="dialog" aria-modal="true" aria-labelledby="add-data-title">
      <header className="registration-dialog-header">
        <h2 id="add-data-title">Add data</h2>
        <button type="button" className="dialog-close" aria-label="Close" onClick={onClose}>×</button>
      </header>
      <div className="registration-dialog-body">
        {onImage && <NativeDataNavigation active="data" disabled={busy} onImage={onImage} onData={() => {}} />}
        <div className="registration-dataset"><div><span>Reference image</span><strong>{reference}</strong></div></div>
        {libraryError && <p role="alert" className="native-envelope-error">{libraryError}</p>}
        {files.length > 0 && <div className="native-associated-files"><strong>Attached data</strong>
          <ul>{files.map((name, index) => <li key={index}>{name}</li>)}</ul></div>}
        {onKind && <label className="import-image-type"><span>Data type</span>
          <select value={kind} disabled={busy} onChange={(event) => onKind(event.currentTarget.value as "rgb" | "tractogram" | "fa")}>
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
        <button type="button" className="is-primary" disabled={!file || busy || Boolean(fileTypeError)} onClick={onAdd}>{tract ? "Add tractogram" : fa ? "Add FA" : "Add RGB"}</button>
      </footer>
    </section>
  </div>;
}
