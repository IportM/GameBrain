import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, Texture, type Group, type Material } from "three";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { dissectionFrame, type DissectionStage, type DissectionSeries } from "./dissectionData";
import { createDissectionCache } from "./dissectionCache";
import { readBoundaryReport, readVisualClosure, type BoundaryCandidate, type BoundaryReport, type ClosureSurface, type VisualClosure } from "./dissectionBoundary";
import { ViewerSidebarHeader } from "./ViewerControls";
import ViewerOrbitControls, { type CameraViewStore } from "./ViewerOrbitControls";
import "./dissectionViewer.css";

function dispose(scene: Group) {
  const materials = new Set<Material>(), textures = new Set<Texture>();
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) { texture.dispose(); if (typeof texture.image?.close === "function") texture.image.close(); }
}

async function loadStage(stage: DissectionStage, signal: AbortSignal, progress: (bytes: number) => void) {
  const response = await fetch(stage.model_url, { signal });
  if (!response.ok || !response.body) throw new Error("Prepared dissection could not be loaded.");
  const buffer = new Uint8Array(stage.bytes);
  const reader = response.body.getReader();
  let received = 0, reported = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (received + value.length > buffer.length) throw new Error("Dissection size changed. Reload the page.");
      buffer.set(value, received); received += value.length;
      if (received - reported > 1_000_000) { progress(received); reported = received; }
    }
    if (received !== buffer.length) throw new Error("Dissection download is incomplete.");
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    progress(received);
    return (await new GLTFLoader().parseAsync(buffer.buffer, "")).scene;
  } finally { await reader.cancel().catch(() => {}); }
}

function DissectionSurface({ scene, center }: { scene: Group; center: [number, number, number] }) {
  const { gl, invalidate } = useThree();
  useEffect(() => {
    const anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    scene.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material.toneMapped) { material.toneMapped = false; material.needsUpdate = true; }
        for (const value of Object.values(material)) if (value instanceof Texture && value.anisotropy !== anisotropy) { value.anisotropy = anisotropy; value.needsUpdate = true; }
      }
    });
    invalidate();
  }, [scene, gl, invalidate]);
  return <group dispose={null} position={[-center[0], -center[1], -center[2]]}><primitive object={scene} /></group>;
}

function BoundaryOutline({ candidate, center }: { candidate: BoundaryCandidate; center: [number, number, number] }) {
  const geometry = useMemo(() => new BufferGeometry().setAttribute("position", new Float32BufferAttribute(candidate.positions, 3)), [candidate]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <lineSegments geometry={geometry} position={[-center[0], -center[1], -center[2]]} renderOrder={20}>
    <lineBasicMaterial color="#ffcd58" depthTest={false} depthWrite={false} toneMapped={false} />
  </lineSegments>;
}

function ClosureCap({ surface, center }: { surface: ClosureSurface; center: [number, number, number] }) {
  const geometry = useMemo(() => new BufferGeometry().setAttribute("position", new Float32BufferAttribute(surface.positions, 3)).setIndex(surface.indices), [surface]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={[-center[0], -center[1], -center[2]]}>
    <meshBasicMaterial color="#929e9e" side={DoubleSide} toneMapped={false} />
  </mesh>;
}

export default function DissectionViewer({ series, cameraViews, resetRevision, onCenter, collapsed, onCollapse }: {
  series: DissectionSeries; cameraViews: { current: CameraViewStore }; resetRevision: number; onCenter: () => void;
  collapsed: boolean; onCollapse: () => void;
}) {
  const [stageIndex, setStageIndex] = useState(0);
  const selectedIndex = Math.min(stageIndex, series.stages.length - 1);
  const pilot = series.stages[selectedIndex];
  const [, refreshResources] = useState(0);
  const [retry, setRetry] = useState(0);
  const [loadedBytes, setLoadedBytes] = useState(0);
  const [error, setError] = useState("");
  const [readyStages, setReadyStages] = useState(0);
  const [textureLimit, setTextureLimit] = useState<number | null>(null);
  const [inspectBoundary, setInspectBoundary] = useState(false);
  const [boundaryReport, setBoundaryReport] = useState<BoundaryReport | null>(null);
  const [boundaryError, setBoundaryError] = useState("");
  const [boundaryIndex, setBoundaryIndex] = useState(0);
  const [closureVisible, setClosureVisible] = useState(true);
  const [closure, setClosure] = useState<VisualClosure | null>(null);
  const [closureError, setClosureError] = useState("");
  const candidates = boundaryReport?.stage === pilot.stage ? boundaryReport.candidates : [];
  const boundary = candidates[Math.min(boundaryIndex, Math.max(0, candidates.length - 1))];
  const { center, extent } = useMemo(() => dissectionFrame(series.stages), [series]);
  const cache = useMemo(() => createDissectionCache(loadStage, dispose), [series]);
  const previews = useMemo(() => createDissectionCache(loadStage, dispose, 512 * 1024 ** 2, 16), [series]);
  const fullScene = cache.peek(pilot);
  const scene = fullScene ?? (pilot.preview ? previews.peek(pilot.preview) : undefined);
  const displayed = fullScene ? pilot : pilot.preview ?? pilot;
  const defaultPosition = useMemo<[number, number, number]>(() => [extent * 1.1, -extent * 1.3, extent * .9], [extent]);
  useEffect(() => () => { cache.clear(); previews.clear(); }, [cache, previews]);
  useEffect(() => {
    setClosure(null); setClosureError("");
    if (!closureVisible || !pilot.closure_url) return;
    const controller = new AbortController();
    void fetch(pilot.closure_url, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("Visual closure unavailable.");
      const result = readVisualClosure(await response.json(), pilot);
      if (!controller.signal.aborted) setClosure(result);
    }).catch((failure) => { if (!controller.signal.aborted) setClosureError(failure instanceof Error ? failure.message : "Visual closure unavailable."); });
    return () => controller.abort();
  }, [closureVisible, pilot]);
  useEffect(() => {
    setBoundaryReport(null); setBoundaryError(""); setBoundaryIndex(0);
    if (!inspectBoundary || !pilot.boundary_url) return;
    const controller = new AbortController();
    void fetch(pilot.boundary_url, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("Boundary inspection unavailable.");
      const report = readBoundaryReport(await response.json(), pilot);
      if (!controller.signal.aborted) setBoundaryReport(report);
    }).catch((failure) => { if (!controller.signal.aborted) setBoundaryError(failure instanceof Error ? failure.message : "Boundary inspection unavailable."); });
    return () => controller.abort();
  }, [inspectBoundary, pilot]);
  useEffect(() => {
    let cancelled = false;
    let release: (() => void) | undefined;
    setError(""); setLoadedBytes(cache.peek(pilot) ? pilot.bytes : 0);
    // Do not download/decode a large model for every step crossed while dragging.
    const timer = window.setTimeout(() => {
      const lease = cache.retain(pilot, (bytes) => { if (!cancelled) setLoadedBytes(bytes); });
      release = lease.release;
      void lease.promise.then(() => { if (!cancelled) refreshResources((value) => value + 1); }).catch((failure) => {
        if (!cancelled) setError(failure instanceof Error ? failure.message : "Surface unavailable.");
      });
    }, cache.peek(pilot) ? 0 : 150);
    return () => { cancelled = true; window.clearTimeout(timer); release?.(); };
  }, [cache, pilot, retry]);
  useEffect(() => {
    if (!pilot.preview) return;
    let cancelled = false;
    const lease = previews.retain(pilot.preview);
    void lease.promise.then(() => { if (!cancelled) refreshResources((value) => value + 1); }).catch(() => {});
    return () => { cancelled = true; lease.release(); };
  }, [previews, pilot, retry]);
  useEffect(() => {
    let cancelled = false;
    let release: (() => void) | undefined;
    const assets = series.stages.flatMap((stage) => stage.preview ? [stage.preview] : []);
    // Previews have a separate small cache; full-quality evictions never remove them.
    void (async () => {
      for (const asset of assets) {
        if (cancelled) break;
        if (previews.peek(asset)) continue;
        const lease = previews.retain(asset);
        release = lease.release;
        try {
          await lease.promise;
          if (!cancelled) {
            setReadyStages(assets.filter((candidate) => previews.peek(candidate)).length);
            refreshResources((value) => value + 1);
          }
        } catch { /* The selected stage can retry a failed preview. */ }
        finally { lease.release(); }
      }
    })();
    return () => { cancelled = true; release?.(); };
  }, [previews, series]);
  useEffect(() => {
    // Warm navigation before spending bandwidth on full-quality neighbours.
    if (!fullScene || readyStages < series.stages.filter((stage) => stage.preview).length) return;
    let cancelled = false;
    let release: (() => void) | undefined;
    const candidates = [series.stages[selectedIndex + 1], series.stages[selectedIndex - 1]]
      .filter((stage) => stage && cache.canPrefetch(pilot, stage));
    void (async () => {
      for (const stage of candidates) {
        if (cancelled) break;
        const lease = cache.retain(stage);
        release = lease.release;
        try {
          await lease.promise;
          if (!cancelled) refreshResources((value) => value + 1);
        } catch { /* A failed prefetch can be retried when selected. */ }
        finally { lease.release(); }
      }
    })();
    return () => { cancelled = true; release?.(); };
  }, [cache, fullScene, pilot, series, selectedIndex, readyStages]);
  return <section className={`viewer dissection-viewer${collapsed ? " is-sidebar-collapsed" : ""}`} aria-label="Dissection surface in 3D">
    <aside className="viewer-sidebar" aria-label="3D view settings">
      <ViewerSidebarHeader collapsed={collapsed} onToggle={onCollapse} onCenter={onCenter} />
      {!collapsed && <div className="viewer-sidebar-content">
        <section className="sidebar-section dissection-summary">
          <p className="sidebar-section-title">Dissection</p>
          <strong>Stage {pilot.stage}</strong>
          <p className="dissection-source" title={pilot.source_file}>{pilot.source_file}</p>
          <dl><dt>Triangles</dt><dd>{displayed.triangles.toLocaleString("en-GB")}</dd>
            <dt>Geometry</dt><dd>{fullScene ? "Full resolution" : "Navigation preview"}</dd><dt>Texture</dt><dd>{displayed.texture_size.join(" × ")} px</dd>
            <dt>JPEG</dt><dd>{fullScene ? "Original" : "Reduced preview"}</dd><dt>Scale</dt><dd>Unspecified</dd></dl>
        </section>
        {(pilot.boundary_url || pilot.closure_url) && <section className="sidebar-section dissection-boundary-controls">
          {pilot.closure_url && <label title="Display-only closure of approved contours; not reconstructed anatomical tissue."><input type="checkbox" checked={closureVisible} onChange={(event) => setClosureVisible(event.currentTarget.checked)} />Visual closure</label>}
          {closureError && <p role="alert">{closureError}</p>}
          {pilot.boundary_url && <label title="Inspection only. Contour is visible through the surface."><input type="checkbox" checked={inspectBoundary} onChange={(event) => setInspectBoundary(event.currentTarget.checked)} />Inspect open boundaries</label>}
          {inspectBoundary && pilot.boundary_url && <>
            {candidates.length > 0 && <label>Contour<select value={boundaryIndex} onChange={(event) => setBoundaryIndex(Number(event.currentTarget.value))}>
              {candidates.map((candidate, index) => <option key={candidate.id} value={index}>Candidate {candidate.id}{candidate.closed_loop ? " · Closed loop" : " · Irregular boundary"}</option>)}
            </select></label>}
            {boundaryError && <p role="alert">{boundaryError}</p>}
            {!boundaryError && !boundaryReport && <p role="status">Loading contours…</p>}
            {!boundaryError && boundaryReport?.stage === pilot.stage && !candidates.length && <p>No open boundary found.</p>}
          </>}
        </section>}
      </div>}
    </aside>
    <div className="dissection-scene">
      <div className="dissection-stage-controls">
        <div className="dissection-stage-heading"><label htmlFor="dissection-stage">Dissection stage</label><span>{readyStages} / {series.stages.length} previews ready</span><output htmlFor="dissection-stage">{pilot.stage}</output></div>
        <div className="dissection-stage-slider">
          <button type="button" className="tool-icon-button" title="Previous stage" aria-label="Previous dissection stage" disabled={selectedIndex === 0} onClick={() => setStageIndex(selectedIndex - 1)}><ChevronLeft size={16} /></button>
          <input id="dissection-stage" className="viewer-range" type="range" min={0} max={series.stages.length - 1} step={1} value={selectedIndex}
            disabled={series.stages.length < 2} aria-valuetext={`Stage ${pilot.stage}`}
            style={{ "--range-progress": `${selectedIndex / Math.max(1, series.stages.length - 1) * 100}%` } as CSSProperties}
            onChange={(event) => setStageIndex(event.currentTarget.valueAsNumber)} />
          <button type="button" className="tool-icon-button" title="Next stage" aria-label="Next dissection stage" disabled={selectedIndex === series.stages.length - 1} onClick={() => setStageIndex(selectedIndex + 1)}><ChevronRight size={16} /></button>
        </div>
        <div className="dissection-stage-ticks" aria-hidden="true">{series.stages.map((stage, index) => <span key={stage.stage}
          style={{ "--tick-position": `${index / Math.max(1, series.stages.length - 1) * 100}%` } as CSSProperties}>{stage.stage}</span>)}</div>
      </div>
      <div className="dissection-canvas">
      <Canvas frameloop="demand" dpr={[1, 1.5]} onCreated={({ gl }) => setTextureLimit(gl.capabilities.maxTextureSize)} camera={{ position: defaultPosition, up: [0, 0, 1], near: extent / 1000, far: extent * 20, fov: 40 }}>
        {scene && <DissectionSurface scene={scene} center={center} />}
        {scene && closureVisible && closure?.stage === pilot.stage && closure.surfaces.map((surface) => <ClosureCap key={surface.candidate_id} surface={surface} center={center} />)}
        {scene && inspectBoundary && boundary && <BoundaryOutline candidate={boundary} center={center} />}
        <ViewerOrbitControls source={`dissection:${series.id}`} views={cameraViews} resetRevision={resetRevision}
          revision={series.revision} defaultPosition={defaultPosition} minDistance={extent / 20} maxDistance={extent * 10} enableDamping={false} />
      </Canvas>
      {!scene && <div className="dissection-status" role={error ? "alert" : "status"}>
        {error || (loadedBytes === pilot.bytes ? `Preparing stage ${pilot.stage}…` : `Loading stage ${pilot.stage}…`)}
        {!error && loadedBytes < pilot.bytes && <progress value={loadedBytes} max={pilot.bytes} aria-label="Dissection download" />}
        {error && <button type="button" className="tool-icon-button" title="Retry stage" aria-label="Retry stage" onClick={() => setRetry((value) => value + 1)}><RotateCcw size={16} /></button>}
      </div>}
      {scene && !fullScene && <div className="dissection-quality" role={error ? "alert" : "status"}>
        {error || `Preview · Full quality ${Math.round(loadedBytes / pilot.bytes * 100)}%`}
        {error && <button type="button" className="tool-icon-button" title="Retry full quality" aria-label="Retry full quality" onClick={() => setRetry((value) => value + 1)}><RotateCcw size={16} /></button>}
      </div>}
      {scene && textureLimit !== null && Math.max(...displayed.texture_size) > textureLimit && <div className="dissection-status" role="status">
        Original texture exceeds this GPU's {textureLimit} px limit. Full texture resolution is unavailable on this device.
      </div>}
      </div>
    </div>
  </section>;
}
