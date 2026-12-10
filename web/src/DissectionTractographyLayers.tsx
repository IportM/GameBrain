import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useThree } from "@react-three/fiber";
import { DoubleSide, Mesh, MeshLambertMaterial, type Group, type Material } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Eye, EyeOff } from "lucide-react";
import { LayeredAtlasRenderer } from "./SceneSupport";
import { bundleGeometryBytes, compactBundleColors, withBundleLoadSlot } from "./dissectionBundleResources";
import { bundleKey, bundleForQuality, bundlePreviewWithinSource, canSelectBundle, selectBundleCollection, validDissectionBundle, type DissectionBundle, type BundleQuality } from "./dissectionTractography";
import { bradiphoEndpoint, bradiphoSpecimen } from "./bradiphoSpecimens";

function dispose(scene: Group) {
  const materials = new Set<Material>();
  scene.traverse((object) => { if (object instanceof Mesh) { object.geometry.dispose(); (Array.isArray(object.material) ? object.material : [object.material]).forEach((m) => materials.add(m)); } });
  materials.forEach((m) => m.dispose());
}
export function useDissectionTractography(specimen: string) {
  const [sources, setBundles] = useState<DissectionBundle[]>([]);
  const [quality, setQuality] = useState<BundleQuality>("preview");
  const bundles = useMemo(() => sources.map((bundle) => bundleForQuality(bundle, quality)), [sources, quality]);
  const [selected, setSelected] = useState<string[]>([]);
  const [collection, setCollection] = useState("");
  const [opacity, setOpacity] = useState(1), [through, setThrough] = useState(false);
  const [error, setError] = useState("");
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [geometryBytes, setGeometryBytes] = useState<Record<string, number>>({});
  const reportMemory = useCallback((key: string, bytes: number) => setGeometryBytes((current) => ({ ...current, [key]: bytes })), []);
  const report = useCallback((key: string, message: string) => setStatuses((current) => ({ ...current, [key]: message })), []);
  useEffect(() => {
    setBundles([]); setSelected([]); setError(""); setStatuses({}); setGeometryBytes({});
    if (!bradiphoSpecimen(specimen)) return;
    const endpoint = bradiphoEndpoint(specimen, "tractography");
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Bundle service unavailable. Reload after the server update.");
      const data = await response.json();
      if (!Array.isArray(data.bundles) || !data.bundles.every((b: unknown) => validDissectionBundle(b))) throw new Error("Invalid bundle catalogue.");
      const entries = data.bundles as DissectionBundle[];
      for (const b of entries) {
        const expected = `${endpoint}/${b.collection}/${b.bundle}/model.glb?v=${b.source_sha256}`;
        if (b.specimen !== specimen || b.model_url !== expected) throw new Error("Invalid bundle specimen or asset URL.");
        if (b.preview && !bundlePreviewWithinSource(b)) { delete b.preview; continue; }
        if (b.preview && b.preview.model_url !== `${endpoint}/${b.collection}/${b.bundle}/preview.glb?v=${b.source_sha256}:${b.preview.target_triangles}:${b.preview.bytes}:${b.preview.algorithm_version ?? 1}`) throw new Error("Invalid bundle preview URL.");
      }
      if (new Set(entries.map(bundleKey)).size !== entries.length) throw new Error("Duplicate bundles.");
      if (!controller.signal.aborted) { setBundles(entries); setCollection(entries[0]?.collection ?? ""); }
    }).catch((failure) => { if (!controller.signal.aborted) setError(String(failure)); });
    return () => controller.abort();
  }, [specimen]);
  const changeCollection = (next: string) => {
    if (next === collection || !bundles.some((bundle) => bundle.collection === next)) return;
    setCollection(next); setSelected([]); setStatuses({}); setError("");
  };
  const changeQuality = (next: BundleQuality) => {
    if (next === quality) return;
    setQuality(next); setSelected([]); setStatuses({}); setGeometryBytes({}); setError("");
  };
  const active = bundles.filter((b) => selected.includes(bundleKey(b)));
  const toggle = (bundle: DissectionBundle) => {
    const key = bundleKey(bundle);
    if (selected.includes(key)) {
      setSelected(selected.filter((id) => id !== key)); setError("");
      setStatuses((current) => { const next = { ...current }; delete next[key]; return next; });
      return;
    }
    if (!canSelectBundle(active, bundle, geometryBytes)) { setError("Estimated memory limit reached: hide a bundle before adding this one."); return; }
    setSelected([...selected, key]); setError("");
  };
  const setCollectionVisible = (visible: boolean) => {
    const result = selectBundleCollection(bundles, selected, collection, visible, geometryBytes);
    setSelected(result.selected);
    setError(result.skipped ? `Estimated memory limit: ${result.skipped} bundle(s) could not be added.` : "");
    if (!visible) setStatuses((current) => Object.fromEntries(Object.entries(current).filter(([key]) => result.selected.includes(key))));
  };
  return { bundles, collection, setCollection: changeCollection, quality, setQuality: changeQuality, active, selected, toggle, setCollectionVisible, opacity, setOpacity, through, setThrough, error, statuses, report, reportMemory };
}
type State = ReturnType<typeof useDissectionTractography>;
export function DissectionTractographyToolbar({ state }: { state: State }) {
  if (!state.bundles.length) return <div className="dissection-bundle-toolbar"><small role={state.error ? "alert" : undefined}>{state.error || "Tractography surfaces not prepared on this installation."}</small></div>;
  const collectionVisible = state.active.some((b) => b.collection === state.collection);
  return <section className="dissection-bundle-toolbar" aria-label="Dissection tractography">
    <div className="dissection-bundle-heading"><strong>Tractography <small>Source surfaces</small></strong>
      <label>Collection <select aria-label="Bundle collection" value={state.collection} onChange={(e) => state.setCollection(e.currentTarget.value)}>
        {[...new Set(state.bundles.map((b) => b.collection))].map((c) => <option key={c}>{c}</option>)}
      </select></label>
      <label>Quality <select aria-label="Bundle quality" title="Preview simplifies surfaces for navigation. Full resolution retains the original geometry. Changing quality clears the selection." value={state.quality} onChange={(e) => state.setQuality(e.currentTarget.value as BundleQuality)}>
        <option value="preview">Preview</option><option value="full">Full resolution</option>
      </select></label>
      <button type="button" className="global-reset-button dissection-bundle-toggle" title={collectionVisible ? "Hide all bundles in this collection" : "Show all bundles in this collection, within the memory budget"} onClick={() => state.setCollectionVisible(!collectionVisible)}>
        {collectionVisible ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}{collectionVisible ? "Hide all" : "Show all"}
      </button>
      <label className="dissection-bundle-opacity">Opacity <output>{Math.round(state.opacity * 100)}%</output><input className="viewer-range" type="range" aria-label="Bundle opacity" min={.1} max={1} step={.05} value={state.opacity}
        style={{ "--range-progress": `${(state.opacity - .1) / .9 * 100}%` } as CSSProperties} onChange={(e) => state.setOpacity(e.currentTarget.valueAsNumber)} /></label>
      <label title="Show bundle surfaces through tissue; depth is still respected between bundles."><input type="checkbox" checked={state.through} onChange={(e) => state.setThrough(e.currentTarget.checked)} />Through brain</label>
    </div>
    <div className="dissection-bundle-list">{state.bundles.filter((b) => b.collection === state.collection).map((b) =>
      <label key={bundleKey(b)} title={`${b.source_file}\n${b.triangles.toLocaleString("en-GB")} triangles · original vertex colors`}>
        <input type="checkbox" aria-label={b.bundle} checked={state.selected.includes(bundleKey(b))} onChange={() => state.toggle(b)} /><span>{b.bundle}{state.quality === "preview" && b.display_quality === "full" && <small> (full)</small>}</span>
      </label>)}</div>
    {state.error && <p role="alert">{state.error}</p>}
    {state.quality === "preview" && state.bundles.some((b) => b.collection === state.collection && b.display_quality === "full") && <small>Some previews are not prepared; those bundles use full resolution.</small>}
    {state.quality === "preview" && state.bundles.some((b) => b.collection === state.collection && b.preview && b.preview.triangles > b.preview.target_triangles) && <small>Some previews exceed their triangle target; the memory limit still applies.</small>}
    {state.active.map((b) => <small role="status" key={bundleKey(b)}>{b.bundle}: {state.statuses[bundleKey(b)] || "Loading..."}</small>)}
  </section>;
}
function BundleSurface({ bundle, opacity, through, center, report, reportMemory }: { bundle: DissectionBundle; opacity: number; through: boolean; center: [number, number, number]; report: State["report"]; reportMemory: State["reportMemory"] }) {
  const [scene, setScene] = useState<Group | null>(null);
  const { invalidate } = useThree();
  useEffect(() => {
    const controller = new AbortController(); let prepared: Group | undefined;
    report(bundleKey(bundle), "Queued...");
    void withBundleLoadSlot(controller.signal, async () => {
      report(bundleKey(bundle), "Loading...");
      const response = await fetch(bundle.model_url!, { signal: controller.signal });
      if (!response.ok || response.headers.get("content-type")?.includes("text/html")) throw new Error("Bundle download unavailable.");
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== bundle.bytes) throw new Error("Incomplete bundle download.");
      if (controller.signal.aborted) return;
      report(bundleKey(bundle), "Preparing display...");
      prepared = (await new GLTFLoader().parseAsync(buffer, "")).scene;
      if (controller.signal.aborted) { dispose(prepared); prepared = undefined; return; }
      let vertices = 0, triangles = 0;
      const meshes: Mesh[] = [];
      prepared.traverse((object) => { if (object instanceof Mesh) meshes.push(object); });
      for (const object of meshes) {
        const position = object.geometry.getAttribute("position");
        vertices += position.count; triangles += (object.geometry.index?.count ?? position.count) / 3;
        const display = await compactBundleColors(object.geometry, controller.signal);
        (Array.isArray(object.material) ? object.material : [object.material]).forEach((m) => m.dispose());
        if (!object.geometry.getAttribute("normal")) object.geometry.computeVertexNormals();
        object.material = new MeshLambertMaterial({ color: display.color, vertexColors: display.vertexColors, side: DoubleSide, toneMapped: false });
        object.userData.sourceAlpha = display.sourceAlpha;
        object.userData.sourceOpacity = display.alpha;
        object.raycast = () => undefined;
      }
      if (vertices !== bundle.vertices || triangles !== bundle.triangles) throw new Error("Bundle geometry does not match its manifest.");
      reportMemory(bundleKey(bundle), bundleGeometryBytes(prepared));
      setScene(prepared); report(bundleKey(bundle), "Ready"); invalidate();
    }).catch((failure) => { if (prepared) { dispose(prepared); prepared = undefined; } if (!controller.signal.aborted) report(bundleKey(bundle), String(failure)); });
    return () => { controller.abort(); if (prepared) dispose(prepared); };
  }, [bundle, invalidate, report, reportMemory]);
  useEffect(() => {
    scene?.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      object.layers.set(through ? 2 : 0);
      const material = object.material as MeshLambertMaterial;
      // Enable blending for source alpha as well as the user opacity.
      const transparent = opacity < 1 || Boolean(object.userData.sourceAlpha);
      if (material.transparent !== transparent) { material.transparent = transparent; material.needsUpdate = true; }
      material.opacity = opacity * (object.userData.sourceOpacity ?? 1); material.depthWrite = !transparent;
    }); invalidate();
  }, [scene, opacity, through, invalidate]);
  return scene ? <group position={[-center[0], -center[1], -center[2]]}><primitive object={scene} dispose={null} /></group> : null;
}
export function DissectionTractographyOverlay({ state, center }: { state: State; center: [number, number, number] }) {
  return <>
    {state.active.length > 0 && <>
      {/* Photographic surfaces and annotations are unlit; these lights reveal bundle normals only. */}
      <ambientLight intensity={0.3} />
      <directionalLight position={[3, -4, 5]} intensity={1.8} />
      <directionalLight position={[-3, 2, -1]} intensity={0.45} />
    </>}
    {state.active.map((bundle) => <BundleSurface key={`${bundleKey(bundle)}:${bundle.source_sha256}:${bundle.display_quality}`} bundle={bundle} opacity={state.opacity} through={state.through} center={center}
      report={state.report} reportMemory={state.reportMemory} />)}
    {state.through && state.active.length > 0 && <LayeredAtlasRenderer overlayVisible={false} connectivityVisible />}
  </>;
}
