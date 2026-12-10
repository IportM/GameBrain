import { Eye, Plus, RotateCcw, Trash2, Upload, X } from "lucide-react";
import type { AllenRegistrationState, ModalityRecord, RegistrationState } from "./data";
import { useNativeAttachments } from "./useNativeAttachments";
import type { NativeSpaceLibrary } from "./nativeSpaceContext";

export default function MyDataDialog({ image, registration, modalities, busy, onClose, onViewReference, onImportSpace, onImportData, onAdd, onRegistration, onDeleteReference, onViewModality, onDeleteModality, spaces, spaceError, switching, onActivateSpace }: {
  image: RegistrationState; registration: AllenRegistrationState; modalities: ModalityRecord[]; busy: boolean;
  onClose: () => void; onViewReference: () => void; onImportSpace: () => void; onAdd: () => void;
  onImportData?: () => void;
  onRegistration: () => void; onDeleteReference: () => void;
  onViewModality: (id: string) => void; onDeleteModality: (id: string) => void;
  spaces?: NativeSpaceLibrary | null; spaceError?: string; switching?: boolean; onActivateSpace?: (id: string) => void;
}) {
  const native = image.viewerManifest?.import_mode === "native";
  const { items, loading, error, reload } = useNativeAttachments(native, image.viewerManifest?.native?.fa?.source_file);
  const requiresFa = image.viewerManifest?.native?.image_kind === "rgb" && !image.viewerManifest.native.fa;
  const requiresMask = image.viewerManifest?.mask_available === false;
  const ready = registration.status === "completed" && registration.hasNativeAssets;
  const status = registration.status === "running" ? "Running" : registration.status === "failed" ? "Interrupted" : ready ? "Ready" : "Not calculated";
  return <div className="registration-overlay" role="presentation">
    <section className="registration-dialog my-data-dialog" role="dialog" aria-modal="true" aria-labelledby="my-data-title">
      <header className="registration-dialog-header"><h2 id="my-data-title">My data</h2>
        <button type="button" className="dialog-close" aria-label="Close My data" onClick={onClose}><X size={18} /></button></header>
      <div className="registration-dialog-body my-data-body">
        <section className="my-data-section" aria-labelledby="my-spaces-title">
          <div className="my-data-section-heading"><h3 id="my-spaces-title">Native spaces</h3>{spaces && <span className="native-space-count">{spaces.spaces.length} / {spaces.limit}</span>}</div>
          <div className="my-data-row">
            {spaces && spaces.spaces.length > 0 && <label className="native-space-picker">Active space<select aria-label="Active native space" value={spaces.activeId ?? ""} disabled={busy || switching} onChange={(event) => onActivateSpace?.(event.currentTarget.value)}>
              {spaces.spaces.map((space) => <option value={space.id} key={space.id}>{space.name} · {space.kind === "anatomical" ? "RARE / T2" : space.kind === "rgb" ? "RGB" : space.kind === "image" ? "NIfTI image" : "FA / scalar"}</option>)}
            </select></label>}
            <button type="button" disabled={busy || switching || Boolean(spaces && spaces.spaces.length >= spaces.limit)} onClick={onImportSpace}><Plus size={14} />Import native space</button>
          </div>
          {spaces && spaces.spaces.length >= spaces.limit && <p className="my-data-empty">Library full · Remove a space before importing another</p>}
          {switching && <p role="status">Saving view and switching space…</p>}
          {spaceError && <p role="alert">{spaceError}</p>}
        </section>
        <section className="my-data-section" aria-labelledby="my-reference-title">
          <h3 id="my-reference-title">Reference image</h3>
          <div className="my-data-row"><div className="my-data-name"><strong>{image.fileName ?? "Imported image"}</strong>
            <span>{native ? image.viewerManifest?.native?.image_kind === "rgb" ? "RGB · Native space" : "Scalar image · Native space" : requiresMask ? "Scalar image · No brain mask" : image.viewerManifest?.reference_kind === "image" ? "Scalar image · Brain mask available" : "Anatomical image · Brain mask available"}</span></div>
            <button type="button" onClick={onViewReference}><Eye size={14} />Show image</button>
            </div>
        </section>
        <section className="my-data-section" aria-labelledby="my-attached-title">
          <div className="my-data-section-heading"><h3 id="my-attached-title">Attached data</h3>
            <button type="button" data-tour="add-data" disabled={busy} onClick={onAdd}><Plus size={14} />Add data</button></div>
          {loading && <p role="status">Loading attached data…</p>}
          {error && <div role="alert"><p>{error}</p><button type="button" disabled={loading} onClick={reload}><RotateCcw size={14} />Retry list</button></div>}
          {!loading && !error && !items.length && !modalities.length && <p className="my-data-empty">No attached data</p>}
          {items.map((item) => <div className="my-data-row" key={item.id}><div className="my-data-name"><strong>{item.name}</strong><span>{item.kind}</span></div></div>)}
          {modalities.map((modality) => <div className="my-data-row" key={modality.id}>
            <div className="my-data-name"><strong>{modality.name}</strong><span>{modality.sourceFile}</span></div>
            <button type="button" onClick={() => onViewModality(modality.id)}><Eye size={14} />Show</button>
            <button type="button" className="tool-icon-button is-danger" title={`Remove ${modality.name}`} aria-label={`Remove ${modality.name}`} disabled={busy} onClick={() => onDeleteModality(modality.id)}><Trash2 size={15} /></button>
          </div>)}
        </section>
        <section className="my-data-section" aria-labelledby="my-registration-title">
          <h3 id="my-registration-title">Allen registration</h3>
          <div className="my-data-row"><div className="my-data-name"><strong>{status}</strong>{requiresFa && <span>FA image required</span>}</div>
            <button type="button" data-tour="registration-action" disabled={Boolean(requiresFa) || requiresMask || (busy && registration.status !== "running")} onClick={onRegistration}>{requiresMask ? "Brain mask required" : registration.status === "running" ? "View progress" : ready ? "Review registration" : "Set up registration"}</button></div>
        </section>
        <div className="my-data-danger-zone"><button type="button" className="is-danger" disabled={busy} onClick={onDeleteReference}><Trash2 size={14} />Remove reference and attached data</button></div>
      </div>
      <footer className="registration-dialog-actions">
        {onImportData && <button type="button" data-tour="import-data" disabled={busy || switching} onClick={onImportData}><Upload size={14} aria-hidden="true" />Import data</button>}
        <button type="button" onClick={onClose}>Close</button>
      </footer>
    </section>
  </div>;
}
