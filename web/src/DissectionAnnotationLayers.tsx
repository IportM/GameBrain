import { useEffect, useMemo, useState, type CSSProperties, type MutableRefObject } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import { Float32BufferAttribute, Mesh, MeshBasicMaterial, Points, PointsMaterial, SRGBColorSpace, Color, type Group, type Material } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import RegionTree from "./RegionTree";
import RegionTooltip from "./RegionTooltip";
import { updateRegionSelection, shouldReleaseRegionSelection, type SelectedRegion } from "./regionSelection";
import { validDissectionAnnotationLayer, type DissectionAnnotationAtlas, type DissectionAnnotationLayer } from "./dissectionAnnotations";
import { bradiphoEndpoint, bradiphoSpecimen } from "./bradiphoSpecimens";

type Gesture = MutableRefObject<{ down: boolean; dragged: boolean; x: number; y: number; button: number }>;
function dispose(scene: Group) {
  const materials = new Set<Material>();
  scene.traverse((object) => { if (object instanceof Mesh || object instanceof Points) { object.geometry.dispose(); for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material); } });
  materials.forEach((material) => material.dispose());
}
async function json(response: Response) {
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Annotation service unavailable. Reload the page after the server update.");
  return response.json();
}

export function useDissectionAnnotations(specimen: string, epoch: string, gesture: Gesture) {
  const [atlases, setAtlases] = useState<DissectionAnnotationAtlas[]>([]);
  const [atlas, setAtlas] = useState("manual_gyral");
  const [visible, setVisible] = useState(true), [opacity, setOpacity] = useState(.65), [search, setSearch] = useState("");
  const [mode, setMode] = useState<"surface" | "source">("surface");
  const [selected, setSelected] = useState<SelectedRegion[]>([]), [hovered, setHovered] = useState<number | null>(null);
  const [isolated, setIsolated] = useState(false), [error, setError] = useState("");
  const [loaded, setLoaded] = useState<{ key: string; layer: DissectionAnnotationLayer; scene: Group; mode: "surface" | "source"; regions: DissectionAnnotationLayer["regions"] } | null>(null);
  const [loading, setLoading] = useState(false);
  const asset = atlases.find((entry) => entry.id === atlas)?.epochs.find((entry) => entry.epoch === epoch);
  const key = asset ? `${specimen}:${atlas}:${epoch}:${asset.revision}:${mode}` : "";
  const data = loaded?.key === key ? loaded : null;
  useEffect(() => {
    setAtlases([]); setSelected([]); setHovered(null); setIsolated(false);
    if (!bradiphoSpecimen(specimen)) return;
    const controller = new AbortController();
    void fetch(bradiphoEndpoint(specimen, "annotations"), { signal: controller.signal, cache: "no-store" }).then(json).then((value) => {
      if (controller.signal.aborted) return;
      const entries = Array.isArray(value.atlases) ? value.atlases as DissectionAnnotationAtlas[] : [];
      setAtlases(entries); setAtlas((current) => entries.some((entry) => entry.id === current) ? current : entries[0]?.id ?? "");
    }).catch((failure) => { if (!controller.signal.aborted) setError(String(failure)); });
    return () => controller.abort();
  }, [specimen]);
  useEffect(() => { setSelected([]); setHovered(null); setIsolated(false); setSearch(""); }, [atlas]);
  useEffect(() => {
    const controller = new AbortController(); let prepared: Group | undefined;
    setLoaded(null); setHovered(null); setError(""); setLoading(Boolean(asset));
    if (asset) void (async () => {
      const layer = await json(await fetch(asset.manifest_url, { signal: controller.signal }));
      if (!validDissectionAnnotationLayer(layer) || layer.specimen !== specimen || layer.atlas !== atlas || layer.epoch !== epoch) throw new Error("Annotation layer does not match this specimen, atlas and epoch.");
      const actualMode = mode === "surface" && layer.surface?.color_method === "matched-source-point-rgba" ? "surface" : "source";
      const modelUrl = actualMode === "surface" ? asset.model_url.replace(/\/model\.glb(?=\?|$)/, "/surface.glb") : asset.model_url;
      const response = await fetch(modelUrl, { signal: controller.signal });
      if (!response.ok) throw new Error("Annotation geometry unavailable.");
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== (actualMode === "surface" ? layer.surface!.bytes : layer.bytes)) throw new Error("Annotation download is incomplete.");
      const scene = (await new GLTFLoader().parseAsync(buffer, "")).scene;
      prepared = scene;
      const known = new Set(layer.regions.map((region) => region.id));
      scene.traverse((object) => {
        if (!(object instanceof Mesh || object instanceof Points)) return;
        let parent = object as typeof object | null; let id: number | null = null;
        while (parent) { const match = parent.name.match(/^region_(\d+)$/); if (match) { id = Number(match[1]); break; } parent = parent.parent as typeof parent; }
        if (id === null || !known.has(id)) throw new Error("Annotation geometry has an unknown region identifier.");
        object.userData.bradipho_region_id = id;
        const colors = object.geometry.getAttribute("color");
        if (!colors) throw new Error("Annotation colours unavailable.");
        const channels = colors.itemSize >= 4 ? 4 : 3;
        const linear = new Float32Array(colors.count * channels), color = new Color();
        for (let i = 0; i < colors.count; i++) {
          color.setRGB(colors.getX(i), colors.getY(i), colors.getZ(i), SRGBColorSpace); color.toArray(linear, i * channels);
          if (channels === 4) linear[i * channels + 3] = colors.getW(i);
        }
        object.geometry.setAttribute("color", new Float32BufferAttribute(linear, channels));
        object.geometry.computeBoundingSphere();
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
        object.material = object instanceof Points ? new PointsMaterial({ vertexColors: true, size: 2, sizeAttenuation: false, transparent: true, depthWrite: false, toneMapped: false })
          : new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, toneMapped: false });
        const raycast = object.raycast;
        object.raycast = (raycaster, intersections) => { if (!(gesture.current.down && gesture.current.dragged)) raycast.call(object as Mesh & Points, raycaster, intersections); };
        object.renderOrder = 3;
      });
      if (controller.signal.aborted) { dispose(scene); prepared = undefined; return; }
      const regions = actualMode === "surface" ? layer.regions.filter((region) => layer.surface!.region_ids.includes(region.id)) : layer.regions;
      setLoaded({ key, layer, scene, mode: actualMode, regions });
    })().catch((failure) => { if (prepared) { dispose(prepared); prepared = undefined; } if (!controller.signal.aborted) setError(String(failure)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    else setLoading(false);
    return () => { controller.abort(); if (prepared) dispose(prepared); };
  }, [key]);
  const selectedIds = useMemo(() => new Set(selected.map((entry) => entry.id)), [selected]);
  const select = (id: number | null, additive = false) => {
    const next = updateRegionSelection(selected, id === null ? null : { id, detailed: true, hemisphere: bradiphoSpecimen(specimen)?.hemisphere ?? "right" }, additive);
    setSelected(next);
    if (!next.length) setIsolated(false);
  };
  useEffect(() => {
    if (!selected.length) return;
    const release = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (shouldReleaseRegionSelection(event, Boolean(target?.closest("input:not([type='checkbox']):not([type='range']),select,textarea,[contenteditable='true']")), Boolean(document.querySelector("[role='dialog'],[data-guided-help]")))) { setSelected([]); setIsolated(false); }
    };
    window.addEventListener("keydown", release); return () => window.removeEventListener("keydown", release);
  }, [selected.length]);
  const isolate = visible && isolated && selected.some((entry) => data?.regions.some((region) => region.id === entry.id));
  return { atlases, atlas, setAtlas, visible, setVisible, opacity, setOpacity, search, setSearch, selected, selectedIds, hovered, setHovered,
    isolated: isolate, toggleIsolation: () => setIsolated((value) => !value), data, select, error, loading, setMode,
    available: atlases.some((entry) => entry.epochs.some((item) => item.epoch === epoch)) };
}
type State = ReturnType<typeof useDissectionAnnotations>;

export function DissectionAnnotationSidebar({ state }: { state: State }) {
  const { data } = state;
  const structures = useMemo(() => data?.regions.map((region) => ({ ...region, maskValue: region.id, meshAvailable: true, parentId: null, parentName: null, path: [region.id] })) ?? [], [data]);
  const primary = [...state.selected].reverse().map((entry) => data?.regions.find((region) => region.id === entry.id)).find(Boolean);
  return <section className="sidebar-section dissection-annotations">
    <label className="dissection-atlas-choice">Atlas<select aria-label="Dissection atlas" value={state.atlas} onChange={(event) => state.setAtlas(event.currentTarget.value)}>
      <option value="">None</option>{state.atlases.map((atlas) => <option key={atlas.id} value={atlas.id}>{atlas.name}</option>)}
    </select></label>
    {!state.atlases.length && !state.error && <p className="dissection-source">Annotation layers not prepared on this installation.</p>}
    {state.atlas && <>
      <label className="dissection-closure-toggle"><input type="checkbox" checked={state.visible} onChange={(event) => state.setVisible(event.currentTarget.checked)} />Annotations</label>
      <label className="dissection-annotation-opacity">Opacity <output>{Math.round(state.opacity * 100)}%</output><input className="viewer-range" type="range" aria-label="Dissection annotation opacity" min={.1} max={1} step={.05} value={state.opacity}
        style={{ "--range-progress": `${(state.opacity - .1) / .9 * 100}%` } as CSSProperties} onChange={(event) => state.setOpacity(event.currentTarget.valueAsNumber)} /></label>
      {state.loading && <p role="status" className="dissection-source">Loading annotations...</p>}
      {!state.loading && !data && state.visible && state.atlases.length > 0 && <p className="dissection-source">No annotation layer for this epoch.</p>}
      {data && <>
        <label className="dissection-atlas-choice">Render<select aria-label="Dissection annotation rendering" value={data.mode} onChange={(event) => state.setMode(event.currentTarget.value as "surface" | "source")}>
          <option value="surface" disabled={data.layer.surface?.color_method !== "matched-source-point-rgba"}>Surface colors</option><option value="source">Source annotations</option>
        </select></label>
        {data.mode === "surface" && data.layer.surface && <span className="dissection-source" title="Visual transfer to existing triangles; not a new anatomical segmentation. Unmatched areas retain the photograph.">Surface transfer ({Math.round(100 * data.layer.surface.mapped_triangles / data.layer.surface.total_triangles)}% matched)</span>}
        {data.mode === "source" && data.layer.sampling && data.layer.sampling.display_points < data.layer.sampling.source_points && <span className="dissection-source" title="Annotations sampled for display; source files and the photographic mesh are unchanged.">Display preview ({data.layer.sampling.display_points.toLocaleString("en-GB")} points)</span>}
        <input aria-label="Search dissection regions" type="search" placeholder="Name or source label" value={state.search} onChange={(event) => state.setSearch(event.currentTarget.value)} />
        <div className="dissection-region-list"><RegionTree label="Dissection regions" identifierLabel="Source label" colorHint="Source sample, not a fixed palette." structures={structures} search={state.search} selectedId={state.selected.at(-1)?.id ?? null}
          selectedIds={state.selectedIds} onHover={(region) => state.setHovered(region?.id ?? null)} onSelect={(region, additive) => state.select(region.id, additive)} /></div>
        <div className="dissection-annotation-selection">
          <strong>{primary?.name ?? (state.selected.length ? "Selection absent in this epoch" : "No region selected")}</strong>
          {primary && <span>Source label: {primary.source_label}{state.selected.length > 1 ? ` (${state.selected.length} selected)` : ""}</span>}
          <div className="region-actions"><button type="button" className="global-reset-button" disabled={!state.visible || !data.regions.some((region) => state.selectedIds.has(region.id))} onClick={state.toggleIsolation}>{state.isolated ? "Return" : "Isolate"}</button></div>
        </div>
      </>}
    </>}
    {state.error && <p role="alert" className="dissection-source">{state.error}</p>}
  </section>;
}

export function DissectionAnnotationOverlay({ state, center, extent, gesture }: { state: State; center: [number, number, number]; extent: number; gesture: Gesture }) {
  const { raycaster, invalidate } = useThree();
  useEffect(() => {
    const previous = raycaster.params.Points.threshold;
    raycaster.params.Points.threshold = extent / 700;
    return () => { raycaster.params.Points.threshold = previous; };
  }, [raycaster, extent]);
  useEffect(() => {
    state.data?.scene.traverse((object) => {
      if (!(object instanceof Mesh || object instanceof Points)) return;
      const id = object.userData.bradipho_region_id as number;
      object.visible = !state.isolated || state.selectedIds.has(id);
      const highlighted = state.selectedIds.has(id) || state.hovered === id;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        material.opacity = highlighted ? 1 : state.opacity;
        if (material instanceof PointsMaterial) material.size = highlighted ? 3 : 2;
      }
    });
    invalidate();
  }, [state.data, state.isolated, state.selectedIds, state.hovered, state.opacity]);
  const pick = (event: ThreeEvent<PointerEvent | MouseEvent>, click = false) => {
    if (gesture.current.down || (click && (gesture.current.dragged || gesture.current.button !== 0))) return;
    const id = event.object.userData.bradipho_region_id as number | undefined;
    if (id === undefined) return;
    event.stopPropagation();
    if (click) state.select(id, event.shiftKey); else state.setHovered(id);
  };
  if (!state.data || !state.visible) return null;
  return <group position={[-center[0], -center[1], -center[2]]} onPointerMove={(event) => pick(event)}
    onPointerOut={(event) => { if (!event.intersections.some((hit) => hit.object.userData.bradipho_region_id !== undefined)) state.setHovered(null); }} onClick={(event) => pick(event, true)}>
    <primitive object={state.data.scene} dispose={null} />
  </group>;
}

export function DissectionAnnotationTooltip({ state }: { state: State }) {
  return <RegionTooltip name={state.data?.regions.find((region) => region.id === state.hovered)?.name ?? null} />;
}
