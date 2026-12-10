import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, Texture, type Group, type Material } from "three";
import { ChevronLeft, ChevronRight, RotateCcw, WandSparkles } from "lucide-react";
import { dissectionFrame, type DissectionStage, type DissectionSeries } from "./dissectionData";
import { createDissectionCache } from "./dissectionCache";
import { readBoundaryReport, readVisualClosure, visibleBoundaryCandidates, type BoundaryCandidate, type BoundaryReport, type ClosureSurface, type VisualClosure } from "./dissectionBoundary";
import { ViewerAdvancedControls, ViewerSidebarHeader } from "./ViewerControls";
import ViewerOrbitControls, { type CameraViewStore } from "./ViewerOrbitControls";
import ViewerPerformanceProbe from "./ViewerPerformanceProbe";
import { measureViewerLoad } from "./viewerPerformance";
import { describeTaskFailure } from "./taskFailure";
import "./dissectionViewer.css";
import { useDissectionAnnotations, DissectionAnnotationSidebar, DissectionAnnotationOverlay, DissectionAnnotationTooltip } from "./DissectionAnnotationLayers";
import { annotationAtSurface } from "./dissectionAnnotations";
import { useDissectionTractography, DissectionTractographyToolbar, DissectionTractographyOverlay } from "./DissectionTractographyLayers";
import { bradiphoSpecimen } from "./bradiphoSpecimens";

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

const loadStage = (stage: DissectionStage, signal: AbortSignal, progress: (bytes: number) => void) =>
  measureViewerLoad(stage.model_url.endsWith("preview.glb") ? "dissection-preview" : "dissection-full", () => loadStageData(stage, signal, progress));

async function loadStageData(stage: DissectionStage, signal: AbortSignal, progress: (bytes: number) => void) {
  const response = await fetch(stage.model_url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}: Prepared dissection could not be loaded.`);
  if (!response.body) throw new Error("Dissection download is incomplete.");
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

function ClosureCap({ surface, center, color }: { surface: ClosureSurface; center: [number, number, number]; color: string }) {
  const geometry = useMemo(() => new BufferGeometry().setAttribute("position", new Float32BufferAttribute(surface.positions, 3)).setIndex(surface.indices), [surface]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={[-center[0], -center[1], -center[2]]}>
    <meshBasicMaterial color={color} side={DoubleSide} toneMapped={false} />
  </mesh>;
}

function DissectionFailure({ error, onRetry, preview = false }: { error: string; onRetry: () => void; preview?: boolean }) {
  const failure = describeTaskFailure(error);
  return <div className="dissection-failure">
    <strong>{failure.summary}</strong>
    <p>{preview ? "The navigation preview is still available. " : ""}{failure.guidance}</p>
    <button type="button" className="workflow-text-action" onClick={onRetry}><RotateCcw size={14} />{preview ? "Retry full quality" : "Retry epoch"}</button>
    <details className="workflow-logs"><summary>Technical log</summary><pre>{error}</pre></details>
  </div>;
}

export default function DissectionViewer({ series, initialStage, cameraViews, resetRevision, onCenter, collapsed, onCollapse, closureColor = "#929e9e", onClosureColor, onPrepareClosure, busy = false, specimenControls, onEpochChange }: {
  series: DissectionSeries; cameraViews: { current: CameraViewStore }; resetRevision: number; onCenter: () => void;
  initialStage?: string;
  specimenControls?: ReactNode; onEpochChange?: (stage: string) => void;
  collapsed: boolean; onCollapse: () => void;
  closureColor?: string; onClosureColor?: (color: string) => void; onPrepareClosure?: () => Promise<void>; busy?: boolean;
}) {
  const [stageIndex, setStageIndex] = useState(() => Math.max(0, series.stages.findIndex((stage) => stage.stage === initialStage)));
  const selectedIndex = Math.min(stageIndex, series.stages.length - 1);
  const pilot = series.stages[selectedIndex];
  const annotationGesture = useRef({ down: false, dragged: false, x: 0, y: 0, button: 0 });
  const annotations = useDissectionAnnotations(series.id, pilot.stage, annotationGesture);
  const tractography = useDissectionTractography(series.id);
  useEffect(() => { onEpochChange?.(pilot.stage); }, [pilot.stage, onEpochChange]);
  const [, refreshResources] = useState(0);
  const [retry, setRetry] = useState(0);
  const [loadedBytes, setLoadedBytes] = useState(0);
  const [error, setError] = useState("");
  const [readyStages, setReadyStages] = useState(0);
  const [textureLimit, setTextureLimit] = useState<number | null>(null);
  const [inspectBoundary, setInspectBoundary] = useState(false);
  const [boundaryReport, setBoundaryReport] = useState<BoundaryReport | null>(null);
  const [boundaryError, setBoundaryError] = useState("");
  const [boundaryIndex, setBoundaryIndex] = useState(-1);
  const [closureVisible, setClosureVisible] = useState(true);
  const [closure, setClosure] = useState<VisualClosure | null>(null);
  const [closureError, setClosureError] = useState("");
  const [preparingClosure, setPreparingClosure] = useState(false);
  const candidates = boundaryReport?.stage === pilot.stage ? boundaryReport.candidates : [];
  const boundaries = visibleBoundaryCandidates(candidates, boundaryIndex);
  const { center, extent } = useMemo(() => dissectionFrame(series.stages), [series]);
  const cache = useMemo(() => createDissectionCache(loadStage, dispose), [series]);
  const previews = useMemo(() => createDissectionCache(loadStage, dispose, 512 * 1024 ** 2, 16), [series]);
  const previewAssets = useMemo(() => series.stages.flatMap((stage) => stage.preview ? [stage.preview] : []), [series]);
  const fullScene = cache.peek(pilot);
  const preview = pilot.preview;
  const totalBytes = pilot.bytes;
  const scene = fullScene ?? (preview ? previews.peek(preview) : undefined);
  useEffect(() => {
    if (!scene || !annotations.data) return;
    const originals = new Map<Mesh, Mesh["raycast"]>();
    scene.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const original = object.raycast; originals.set(object, original);
      object.raycast = (raycaster, intersections) => { if (!(annotationGesture.current.down && annotationGesture.current.dragged)) original.call(object, raycaster, intersections); };
    });
    return () => { originals.forEach((original, object) => { object.raycast = original; }); };
  }, [scene, annotations.data]);
  const displayed = fullScene ? pilot : preview ?? pilot;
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
    setBoundaryReport(null); setBoundaryError(""); setBoundaryIndex(-1);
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
    setError(""); setLoadedBytes(cache.peek(pilot) ? totalBytes : 0);
    // Do not download/decode a large model for every step crossed while dragging.
    const retain = () => {
      const lease = cache.retain(pilot, (bytes) => { if (!cancelled) setLoadedBytes(bytes); });
      release = lease.release;
      void lease.promise.then(() => { if (!cancelled) refreshResources((value) => value + 1); }).catch((failure) => {
        if (!cancelled) setError(failure instanceof Error ? failure.message : "Surface unavailable.");
      });
    };
    // Take ownership of an in-flight neighbour before its prefetch lease is released.
    const timer = cache.has(pilot) ? undefined : window.setTimeout(retain, 150);
    if (timer === undefined) retain();
    return () => { cancelled = true; window.clearTimeout(timer); release?.(); };
  }, [cache, pilot, retry, totalBytes]);
  useEffect(() => {
    if (!preview) return;
    let cancelled = false;
    const lease = previews.retain(preview);
    void lease.promise.then(() => { if (!cancelled) refreshResources((value) => value + 1); }).catch(() => {});
    return () => { cancelled = true; lease.release(); };
  }, [previews, preview, retry]);
  useEffect(() => {
    let cancelled = false;
    let release: (() => void) | undefined;
    const assets = previewAssets;
    setReadyStages(0);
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
  }, [previews, previewAssets]);
  useEffect(() => {
    // Warm navigation before spending bandwidth on full-quality neighbours.
    if (!fullScene || readyStages < previewAssets.length) return;
    let cancelled = false;
    let release: (() => void) | undefined;
    const candidates = [series.stages[selectedIndex + 1], series.stages[selectedIndex - 1]]
      .filter((stage) => stage && cache.canPrefetch(pilot, stage))
      .slice(0, 2);
    const timer = window.setTimeout(() => {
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
    }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); queueMicrotask(() => release?.()); };
  }, [cache, fullScene, pilot, series, selectedIndex, readyStages, previewAssets]);
  return <section className={`viewer dissection-viewer${collapsed ? " is-sidebar-collapsed" : ""}`} aria-label="Dissection surface in 3D">
    <aside className="viewer-sidebar" aria-label="3D view settings">
      <ViewerSidebarHeader collapsed={collapsed} onToggle={onCollapse} onCenter={onCenter} />
      {!collapsed && <div className="viewer-sidebar-content">
        <section className="sidebar-section dissection-summary">
          <p className="sidebar-section-title">Display</p>
          <strong>Epoch {pilot.stage}</strong>
          {series.name && <p className="dissection-source">{series.name}</p>}
          {series.attribution && <p className="dissection-attribution"><a href={series.attribution.url} target="_blank" rel="noreferrer">{series.attribution.label}</a><br />
            <a href={series.attribution.licenseUrl} target="_blank" rel="noreferrer">{series.attribution.license}</a><br />Display format converted; source coordinates retained.</p>}
          <p className="dissection-source">{fullScene ? "Full resolution" : preview ? "Navigation preview" : "Loading surface"}</p>
          {pilot.closure_url && <label className="dissection-closure-toggle" title="Cosmetic caps only, not reconstructed tissue. Inspect before use."><input type="checkbox" checked={closureVisible} onChange={(event) => setClosureVisible(event.currentTarget.checked)} />Visual closure</label>}
          {pilot.closure_url && onClosureColor && <label className="dissection-closure-color">Closure color<input type="color" aria-label="Visual closure color" value={closureColor} onChange={(event) => onClosureColor(event.currentTarget.value)} /></label>}
          {onPrepareClosure && !series.reference && <button type="button" className="global-reset-button dissection-fill-button" title="Fill openings across all epochs. Existing visual closures are preserved; original meshes stay unchanged." disabled={busy || preparingClosure || series.stages.every((stage) => Boolean(stage.closure_url))} onClick={() => {
            setPreparingClosure(true); setClosureError("");
            void onPrepareClosure().catch((failure) => setClosureError(failure instanceof Error ? failure.message : "Could not prepare visual closure.")).finally(() => setPreparingClosure(false));
          }}><WandSparkles size={14} aria-hidden="true" />{preparingClosure ? "Starting…" : "Fill all epochs"}</button>}
          {pilot.visual_closure?.status === "partial" && <p role="status">Some openings could not be closed. Review the contours.</p>}
          {pilot.visual_closure?.status === "none" && <p role="status">No fillable opening found.</p>}
          {pilot.visual_closure?.status === "failed" && <p role="status">Visual closure preparation failed. See the import log.</p>}
          {closureError && <p role="alert">{closureError}</p>}
        </section>
        {bradiphoSpecimen(series.id) && <DissectionAnnotationSidebar state={annotations} />}
        <ViewerAdvancedControls>
        <section className="sidebar-section dissection-summary">
          <p className="dissection-source" title={pilot.source_file}>{pilot.source_file}</p>
          <dl><dt>Triangles</dt><dd>{displayed.triangles.toLocaleString("en-GB")}</dd>
            <dt>Geometry</dt><dd>{fullScene ? "Full resolution" : "Navigation preview"}</dd><dt>Texture</dt><dd>{displayed.texture_size.join(" × ")} px</dd>
            <dt>Texture quality</dt><dd>{fullScene ? "Original" : "Reduced preview"}</dd><dt>Scale</dt><dd>Unspecified</dd></dl>
        </section>
        {pilot.boundary_url && <section className="sidebar-section dissection-boundary-controls">
          {pilot.boundary_url && <label title="Inspection only. Contour is visible through the surface."><input type="checkbox" checked={inspectBoundary} onChange={(event) => setInspectBoundary(event.currentTarget.checked)} />Inspect open boundaries</label>}
          {inspectBoundary && pilot.boundary_url && <>
            {candidates.length > 0 && <label>Contour<select value={boundaryIndex} onChange={(event) => setBoundaryIndex(Number(event.currentTarget.value))}>
              <option value={-1}>All candidates ({candidates.length})</option>
              {candidates.map((candidate, index) => <option key={candidate.id} value={index}>Candidate {candidate.id}{candidate.closed_loop ? " · Closed loop" : " · Irregular boundary"}</option>)}
            </select></label>}
            {boundaryError && <p role="alert">{boundaryError}</p>}
            {!boundaryError && !boundaryReport && <p role="status">Loading contours…</p>}
            {!boundaryError && boundaryReport?.stage === pilot.stage && !candidates.length && <p>No open boundary found.</p>}
          </>}
        </section>}
        </ViewerAdvancedControls>
      </div>}
    </aside>
    <div className="dissection-scene">
      <div className="dissection-stage-controls">
        {specimenControls && <div className="dissection-specimen-bar">{specimenControls}</div>}
        <div className="dissection-stage-heading"><label htmlFor="dissection-stage">Dissection epoch</label><span>{readyStages} / {previewAssets.length} previews ready</span><output htmlFor="dissection-stage">{pilot.stage}</output></div>
        <div className="dissection-stage-slider">
          <button type="button" className="tool-icon-button" title="Previous epoch" aria-label="Previous dissection epoch" disabled={selectedIndex === 0} onClick={() => setStageIndex(selectedIndex - 1)}><ChevronLeft size={16} /></button>
          <input id="dissection-stage" className="viewer-range" type="range" min={0} max={series.stages.length - 1} step={1} value={selectedIndex}
            disabled={series.stages.length < 2} aria-valuetext={`Epoch ${pilot.stage}`}
            style={{ "--range-progress": `${selectedIndex / Math.max(1, series.stages.length - 1) * 100}%` } as CSSProperties}
            onChange={(event) => setStageIndex(event.currentTarget.valueAsNumber)} />
          <button type="button" className="tool-icon-button" title="Next epoch" aria-label="Next dissection epoch" disabled={selectedIndex === series.stages.length - 1} onClick={() => setStageIndex(selectedIndex + 1)}><ChevronRight size={16} /></button>
        </div>
        <div className="dissection-stage-ticks" aria-hidden="true">{series.stages.map((stage, index) => <span key={stage.stage}
          style={{ "--tick-position": `${index / Math.max(1, series.stages.length - 1) * 100}%` } as CSSProperties}>{stage.stage}</span>)}</div>
        {bradiphoSpecimen(series.id) && <DissectionTractographyToolbar state={tractography} />}
      </div>
      <div className="dissection-canvas"
        onPointerDownCapture={(event) => { annotationGesture.current = { down: true, dragged: false, x: event.clientX, y: event.clientY, button: event.button }; }}
        onPointerMoveCapture={(event) => { annotationGesture.current.down = event.buttons !== 0; if (event.buttons && Math.hypot(event.clientX - annotationGesture.current.x, event.clientY - annotationGesture.current.y) > 4) annotationGesture.current.dragged = true; }}
        onPointerUpCapture={(event) => { annotationGesture.current.down = false; if (Math.hypot(event.clientX - annotationGesture.current.x, event.clientY - annotationGesture.current.y) > 4) annotationGesture.current.dragged = true; }}
        onPointerCancelCapture={() => { annotationGesture.current.down = false; annotationGesture.current.dragged = true; }} onPointerLeave={() => annotations.setHovered(null)}>
      <Canvas frameloop="demand" dpr={[1, 1.5]} onCreated={({ gl }) => setTextureLimit(gl.capabilities.maxTextureSize)} camera={{ position: defaultPosition, up: [0, 0, 1], near: extent / 1000, far: extent * 20, fov: 40 }}
        onPointerMissed={() => { if (!annotationGesture.current.dragged && annotationGesture.current.button === 0) annotations.select(null); }}>
        <ViewerPerformanceProbe view="dissection" />
        {scene && !annotations.isolated && <group onPointerMove={annotations.data ? (event) => { if (!event.buttons) { event.stopPropagation(); annotations.setHovered(annotations.data?.mode === "surface" ? annotationAtSurface(event.intersections, event.distance, extent * 1e-6) : null); } } : undefined}
          onClick={annotations.data ? (event) => { if (!annotationGesture.current.dragged && annotationGesture.current.button === 0) { event.stopPropagation(); annotations.select(annotations.data?.mode === "surface" ? annotationAtSurface(event.intersections, event.distance, extent * 1e-6) : null, event.shiftKey); } } : undefined}>
          <DissectionSurface scene={scene} center={center} />
          {closureVisible && closure?.stage === pilot.stage && closure.surfaces.map((surface) => <ClosureCap key={surface.candidate_id} surface={surface} center={center} color={closureColor} />)}
        </group>}
        {scene && <DissectionAnnotationOverlay state={annotations} center={center} extent={extent} gesture={annotationGesture} />}
        <DissectionTractographyOverlay state={tractography} center={center} />
        {scene && inspectBoundary && boundaries.map((boundary) => <BoundaryOutline key={boundary.id} candidate={boundary} center={center} />)}
        <ViewerOrbitControls source={`dissection:${series.id}`} views={cameraViews} resetRevision={resetRevision}
          revision={series.revision} defaultPosition={defaultPosition} minDistance={extent / 20} maxDistance={extent * 10} enableDamping={false} />
      </Canvas>
      {!scene && <div className="dissection-status" role={error ? "alert" : "status"}>
        {error ? <DissectionFailure error={error} onRetry={() => setRetry((value) => value + 1)} /> : (loadedBytes === totalBytes ? `Preparing epoch ${pilot.stage}…` : `Loading epoch ${pilot.stage}…`)}
        {!error && loadedBytes < totalBytes && <progress value={loadedBytes} max={totalBytes} aria-label="Dissection download" />}
      </div>}
      {scene && !fullScene && <div className="dissection-quality" role={error ? "alert" : "status"}>
        {error ? <DissectionFailure error={error} preview onRetry={() => setRetry((value) => value + 1)} /> : `Preview · Full quality ${Math.min(100, Math.round(loadedBytes / Math.max(1, totalBytes) * 100))}%`}
      </div>}
      {scene && textureLimit !== null && Math.max(...displayed.texture_size) > textureLimit && <div className="dissection-status" role="status">
        Original texture exceeds this GPU's {textureLimit} px limit. Full texture resolution is unavailable on this device.
      </div>}
      </div>
      <DissectionAnnotationTooltip state={annotations} />
    </div>
  </section>;
}
