import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import NativeTractogramLines, { type NativeTractogram } from "./NativeTractograms";
import NativeTractSliceOverlay from "./NativeTractSliceOverlay";
import CompactNumberInput from "./CompactNumberInput";
import type { TractogramData } from "./nativeTractSlice";
import { tractSliceSpacingMm } from "./nativeTractSlice";
import type { TractColorMode } from "./tractDirectionColors";
import { Canvas, type ThreeEvent } from "@react-three/fiber";
import { useThree } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Mesh, MeshStandardMaterial, type Group, type Material, type Plane as ClippingPlane } from "three";
import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, FrontSide, Matrix4, Plane as VolumeClippingPlane, SRGBColorSpace, Vector3 } from "three";
import NativeSelectedRegion from "./NativeSelectedRegion";
import type { DetailedAnnotationStructure } from "./detailedAnnotations";
import { ViewerAdvancedControls, ViewerDisplayControls, ViewerSidebarHeader } from "./ViewerControls";
import { nativeClippingPlane, nativeCutFaceIndices } from "./nativeClipping";
import type { ImportedManifest } from "./data";
import Workspace from "./Workspace";
import RegistrationBlendControls from "./RegistrationBlendControls";
import SliceViewport from "./SliceViewport";
import SliceLayerToggle from "./SliceLayerToggle";
import { TriangleAlert } from "lucide-react";
import { SliceSettings, SliceSettingsSection } from "./SliceSettings";
import type { Slice3DMode, ClipDirection } from "./atlas";
import { regionSelectionKey, type SelectedRegion, type Hemisphere } from "./regionSelection";
import { regionHoverDelay } from "./regionMeshPerformance";
import { nativeRegionMeshUrl } from "./viewerUrls";
import { pickNativeRegion } from "./nativeRegionPicking";
import { sliceCanvas, sliceSize, sliceVoxel } from "./nativeSliceRendering";
import ViewerOrbitControls, { type CameraViewStore } from "./ViewerOrbitControls";
import ViewerPerformanceProbe from "./ViewerPerformanceProbe";
import { useSpaceSetting } from "./useSpaceSetting";
import ConnectivityVolume from "./ConnectivityVolume";
import { retainConnectivityTexture } from "./connectivityVolumeCache";
import { LayeredAtlasRenderer } from "./SceneSupport";
import { CUT_SURFACE_STENCIL } from "./cutSurfaceMask";
import { nativeConnectivityMatchesGrid, nativeConnectivityMatrix, type NativeConnectivity } from "./nativeConnectivity";
import "./nativeViewer.css";

type Grid = NonNullable<ImportedManifest["native"]>;
type Plane = "coronal" | "sagittal" | "axial";
const axes: Record<Plane, number> = { coronal: 1, sagittal: 0, axial: 2 };
const labels: Record<Plane, string> = { coronal: "Coronal", sagittal: "Sagittal", axial: "Axial" };
const directions: Record<Plane, string[]> = { coronal: ["S", "I", "L", "R"], sagittal: ["S", "I", "P", "A"], axial: ["A", "P", "L", "R"] };


function SlicePlane({ canvas, grid, plane, index, center, masked = false, clipping = null }: { canvas: HTMLCanvasElement; grid: Grid; plane: Plane; index: number; center: Vector3; masked?: boolean; clipping?: ClippingPlane | null }) {
  const texture = useMemo(() => {
    const value = new CanvasTexture(canvas);
    value.colorSpace = SRGBColorSpace;
    return value;
  }, [canvas]);
  const geometry = useMemo(() => {
    const [width, height] = sliceSize(grid.shape, plane);
    const corners = [[-0.5, height - 0.5], [width - 0.5, height - 0.5], [-0.5, -0.5], [width - 0.5, -0.5]];
    const matrix = new Matrix4().set(...grid.affine_mm.flat() as Parameters<Matrix4["set"]>);
    const positions = corners.flatMap(([x, y]) => {
      const voxel = sliceVoxel(grid.shape, plane, index, x, y);
      return new Vector3(voxel[0], voxel[1], voxel[2]).applyMatrix4(matrix).sub(center).toArray();
    });
    const result = new BufferGeometry();
    result.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    result.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
    result.setIndex(nativeCutFaceIndices(positions, clipping));
    result.computeVertexNormals();
    return result;
  }, [grid, plane, index, center, clipping]);
  useEffect(() => () => texture.dispose(), [texture]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} userData={{ nativeSlice: { plane, index, masked } }}><meshBasicMaterial map={texture} alphaTest={0.01} {...CUT_SURFACE_STENCIL} stencilWrite={Boolean(clipping)} side={clipping ? FrontSide : DoubleSide} toneMapped={false} /></mesh>;
}

function disposeEnvelope(scene: Group) {
  scene.traverse((object) => {
    if (object instanceof Mesh) {
      object.geometry.dispose();
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
    }
  });
}

function SignalEnvelope({ scene, opacity, surface, clipping }: { scene: Group; opacity: number; surface: boolean; clipping: ClippingPlane | null }) {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    scene.traverse((object) => {
      if (object instanceof Mesh) {
        object.userData.nativeEnvelope = true;
        object.renderOrder = 0;
        const material = object.material as MeshStandardMaterial;
        material.opacity = opacity;
        material.color.set(surface ? "#a2aaa5" : "#acc3cb");
        material.roughness = surface ? 0.72 : 0.65;
        material.metalness = 0;
        material.clippingPlanes = clipping ? [clipping] : null;
        material.transparent = opacity < 1;
        material.depthWrite = opacity === 1;
        material.needsUpdate = true;
      }
    });
    invalidate();
  }, [scene, opacity, surface, clipping, invalidate]);
  return <primitive object={scene} />;
}

type NativeViewerProps = {
  connectivity?: NativeConnectivity; connectivityControls?: ReactNode;
  connectivityVisible?: boolean; onConnectivityVisibleChange?: (visible: boolean) => void;
  cameraViews: { current: CameraViewStore }; cameraResetRevision: number; workspaceResetRevision: number; onCenterCamera: () => void;
  annotationsVisible: boolean; onAnnotationsVisibleChange: (value: boolean) => void;
  sidebarCollapsed: boolean; onSidebarCollapsedChange: (value: boolean) => void;
  envelopeOpacity: number; onEnvelopeOpacityChange: (value: number) => void;
  slice3DMode: Slice3DMode; onSlice3DModeChange: (mode: Slice3DMode) => void;
  clipDirection: ClipDirection; onClipDirectionChange: (direction: ClipDirection) => void;
  plane: Plane; onPlaneChange: (plane: Plane) => void; indexes: Record<Plane, number>; onIndexChange: (value: number) => void;
  manifest: ImportedManifest; revision: string; name: string; rgbRevision: number; tractRevision: number;
  registrationRevision: string; structures: DetailedAnnotationStructure[]; regionSidebar: ReactNode; availableRegionIds: number[];
  selections: SelectedRegion[]; previewRegionId: number | null; wholeBrainVisible: boolean;
  previewHemisphere: Hemisphere; bilateralSelection: boolean; onHemispheresReady: (ready: boolean) => void;
  isolatedRegions: SelectedRegion[] | null; persistentRegionIds: number[];
  onHoverRegion: (id: number | null, detailed: boolean, hemisphere?: Hemisphere) => void;
  onSelectRegion: (id: number | null, detailed: boolean, additive?: boolean, hemisphere?: Hemisphere) => void;
  onInspectRegion: (id: number | null) => void;
};

export default function NativeViewer({ manifest, revision, name, rgbRevision, tractRevision, registrationRevision, structures,
  regionSidebar, selections, previewRegionId, wholeBrainVisible, isolatedRegions, persistentRegionIds, availableRegionIds, previewHemisphere, bilateralSelection, onHemispheresReady,
  onHoverRegion, onSelectRegion, onInspectRegion, cameraViews, cameraResetRevision, workspaceResetRevision, onCenterCamera,
  annotationsVisible, onAnnotationsVisibleChange, sidebarCollapsed, onSidebarCollapsedChange, envelopeOpacity, onEnvelopeOpacityChange,
  slice3DMode, onSlice3DModeChange, clipDirection, onClipDirectionChange, plane, onPlaneChange, indexes, onIndexChange, connectivity, connectivityControls, connectivityVisible, onConnectivityVisibleChange }: NativeViewerProps) {
  const grid = manifest.native!;
  const connectivityCompatible = connectivity ? nativeConnectivityMatchesGrid(connectivity.manifest, grid) : false;
  const connectivityKey = connectivityCompatible ? `${connectivity?.projectionUrl ?? ""}|${connectivity?.injectionUrl ?? ""}` : "";
  const [signals, setSignals] = useState<{ key: string; projection?: Uint8Array; injection?: Uint8Array } | null>(null);
  const [connectivityError, setConnectivityError] = useState("");
  useEffect(() => {
    setSignals(null); setConnectivityError("");
    if (!connectivityKey) return;
    let cancelled = false;
    const sources = (["projection", "injection"] as const).flatMap((kind) => {
      const url = kind === "projection" ? connectivity?.projectionUrl : connectivity?.injectionUrl;
      return url ? [{ kind, lease: retainConnectivityTexture(url, grid.shape) }] : [];
    });
    void Promise.all(sources.map(async ({ kind, lease }) => [kind, (await lease.promise).image.data] as const)).then((values) => {
      if (!cancelled) setSignals({ key: connectivityKey, ...Object.fromEntries(values) });
    }).catch(() => { if (!cancelled) setConnectivityError("Could not load mapped connectivity. Retry from Connectivity."); });
    return () => { cancelled = true; sources.forEach(({ lease }) => lease.release()); };
  }, [connectivityKey, grid]);
  const connectivityBox = useMemo(() => nativeConnectivityMatrix(grid), [grid]);
  const [volume, setVolume] = useState<Float32Array | null>(null);
  const [error, setError] = useState("");
  const [window, setWindow] = useSpaceSetting(`native:window:${grid.fa?.version ?? "reference"}`, grid.window);
  const [envelope, setEnvelope] = useState<Group | null>(null);
  const [envelopePending, setEnvelopePending] = useState(false);
  const [envelopeError, setEnvelopeError] = useState("");
  const [envelopeVisible, setEnvelopeVisible] = useSpaceSetting("native:envelopeVisible", true);
  const [planesVisible, setPlanesVisible] = useSpaceSetting("native:planesVisible", true);
  const [renderMode, setRenderMode] = useSpaceSetting<"inspection" | "surface">("native:renderMode", "surface");
  const surfaceMode = slice3DMode === "none" ? "whole" : slice3DMode;
  const flipClip = clipDirection === "positive";
  const [envelopeMask, setEnvelopeMask] = useState<Uint8Array | null>(null);
  const [rgb, setRgb] = useState<Uint8Array | null>(null);
  const [rgbName, setRgbName] = useState("");
  const [rgbError, setRgbError] = useState("");
  const [displayRgb, setDisplayRgb] = useSpaceSetting("native:displayRgb", grid.image_kind === "rgb");
  const [atlas, setAtlas] = useState<{ labels: Uint32Array; template: Float32Array } | null>(null);
  const [atlasError, setAtlasError] = useState("");
  const [checkingRegistration, setCheckingRegistration] = useState(false);
  const signalLayers = useMemo(() => connectivity && !checkingRegistration && signals?.key === connectivityKey
    ? { ...signals, opacity: connectivity.opacity, threshold: connectivity.threshold } : undefined,
  [signals, connectivityKey, connectivity?.opacity, connectivity?.threshold, checkingRegistration]);
  const [atlasBlend, setAtlasBlend] = useSpaceSetting("native:atlasBlend", 50);
  const [regionStatuses, setRegionStatuses] = useState<Record<string, string>>({});
  const reportRegionStatus = useCallback((key: string, message: string) => setRegionStatuses((current) => current[key] === message ? current : { ...current, [key]: message }), []);
  const [hemispheres, setHemispheres] = useState<Uint8Array | null>(null);
  const [hemisphereError, setHemisphereError] = useState("");
  const previewSide = bilateralSelection || !hemispheres ? "both" : previewHemisphere;
  const structuresById = useMemo(() => new Map(structures.map((structure) => [structure.id, structure])), [structures]);
  const regionColors = useMemo(() => new Map(structures.map((structure) => [structure.id, structure.color])), [structures]);
  const availableIds = useMemo(() => new Set(availableRegionIds), [availableRegionIds]);
  const [readyPreviewId, setReadyPreviewId] = useState<number | null>(null);
  useEffect(() => {
    if (previewRegionId === null || checkingRegistration) { setReadyPreviewId(null); return; }
    const delay = regionHoverDelay(nativeRegionMeshUrl(previewRegionId, registrationRevision, previewSide));
    if (!delay) { setReadyPreviewId(previewRegionId); return; }
    setReadyPreviewId(null);
    const timer = globalThis.setTimeout(() => setReadyPreviewId(previewRegionId), delay);
    return () => globalThis.clearTimeout(timer);
  }, [previewRegionId, previewSide, checkingRegistration, registrationRevision]);
  const regions3D = useMemo(() => {
    const entries = new Map<string, SelectedRegion>();
    const add = (entry: SelectedRegion) => { if (availableIds.has(entry.id)) entries.set(regionSelectionKey(entry), entry); };
    for (const entry of isolatedRegions ?? persistentRegionIds.map((id) => ({ id, detailed: true, hemisphere: "both" as const }))) add(entry);
    for (const entry of selections) add(entry);
    if (readyPreviewId !== null) add({ id: readyPreviewId, detailed: true, hemisphere: previewSide });
    return [...entries.values()];
  }, [isolatedRegions, persistentRegionIds, selections, readyPreviewId, previewSide, availableIds]);
  const highlightedKeys = useMemo(() => new Set([...selections.map(regionSelectionKey), ...(readyPreviewId === null ? [] : [regionSelectionKey({ id: readyPreviewId, detailed: true, hemisphere: previewSide })])]), [selections, readyPreviewId, previewSide]);
  const selection = useMemo(() => {
    if (!atlas || checkingRegistration) return undefined;
    const targets = [...selections, ...(previewRegionId === null ? [] : [{ id: previewRegionId, detailed: true, hemisphere: previewSide }])];
    if (!hemispheres && targets.some((entry) => entry.hemisphere && entry.hemisphere !== "both")) return undefined;
    const colors = new Map<number | string, number[]>();
    const groups = new Map<number | string, number>();
    for (const [index, { id, hemisphere = "both" }] of targets.entries()) {
      const color = parseInt((regionColors.get(id) ?? "#a2aaa5").replace("#", ""), 16);
      const tint = [color >> 16 & 255, color >> 8 & 255, color & 255];
      const key = (label: number) => hemisphere === "both" ? label : `${label}:${hemisphere}`;
      colors.set(key(id), tint);
      groups.set(key(id), index + 1);
      for (const structure of structures) if (structure.path.includes(id)) { colors.set(key(structure.id), tint); groups.set(key(structure.id), index + 1); }
    }
    return { colors, groups, labels: atlas.labels, hemispheres: hemispheres ?? undefined };
  }, [atlas, selections, previewRegionId, previewSide, regionColors, structures, checkingRegistration, hemispheres]);
  useEffect(() => {
    const controller = new AbortController();
    setAtlas(null); setCheckingRegistration(false); setAtlasError("");
    if (registrationRevision) void (async () => {
      const buffers = await Promise.all(["labels", "template"].map(async (kind) => {
        const response = await fetch(`/api/allen-registration/viewer/native-${kind}.bin?v=${encodeURIComponent(registrationRevision)}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Native atlas inspection unavailable. Run the experimental FA registration again.");
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength !== grid.shape.reduce((a, b) => a * b, 4)) throw new Error("Atlas does not match the native grid.");
        return bytes;
      }));
      if (!controller.signal.aborted) setAtlas({ labels: new Uint32Array(buffers[0]), template: new Float32Array(buffers[1]) });
    })().catch((error) => { if (!controller.signal.aborted) setAtlasError(String(error)); });
    return () => controller.abort();
  }, [registrationRevision, grid]);
  useEffect(() => {
    const controller = new AbortController();
    setHemispheres(null); setHemisphereError("");
    if (registrationRevision) void (async () => {
      for (let attempt = 0; attempt < 30; attempt++) {
        const response = await fetch("/api/allen-registration/hemispheres", { signal: controller.signal, cache: "no-store" });
        if (response.status === 503 && attempt < 29) {
          await response.text();
          await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 500));
          if (controller.signal.aborted) return;
          continue;
        }
        if (!response.ok) throw new Error(await response.text() || "Could not prepare registered hemispheres.");
        const values = new Uint8Array(await response.arrayBuffer());
        if (values.length !== grid.shape.reduce((a, b) => a * b, 1) || values.some((side) => side > 2)) throw new Error("Invalid native hemisphere map.");
        if (!controller.signal.aborted) { setHemispheres(values); onHemispheresReady(true); }
        return;
      }
    })().catch((error) => {
      if (!controller.signal.aborted) { setHemisphereError(error instanceof Error ? error.message : "Hemisphere projection unavailable."); onHemispheresReady(false); }
    });
    return () => controller.abort();
  }, [registrationRevision, grid, onHemispheresReady]);
  const displayedRegions = useMemo(() => annotationsVisible && !checkingRegistration && atlas ? { labels: atlas.labels, colors: regionColors } : undefined,
    [annotationsVisible, checkingRegistration, atlas, regionColors]);
  const atlasOverlay = useMemo(() => atlas && checkingRegistration
    ? { values: atlas.template, support: atlas.labels, blend: atlasBlend } : undefined,
  [atlas, checkingRegistration, atlasBlend]);
  const [tractograms, setTractograms] = useState<NativeTractogram[]>([]);
  const [tractVisibility, setTractVisibility] = useSpaceSetting<Record<string, boolean>>("native:tractVisibility", {});
  const [tractColors, setTractColors] = useSpaceSetting<Record<string, string>>("native:tractColors", {});
  const [tractColorMode, setTractColorMode] = useSpaceSetting<TractColorMode>("native:tractColorMode", "direction");
  const [fullStreamlines, setFullStreamlines] = useSpaceSetting("native:fullStreamlines", false);
  const [tractErrors, setTractErrors] = useState<Record<string, string>>({});
  const [tractData, setTractData] = useState<Record<string, TractogramData>>({});
  const [sliceTractsVisible, setSliceTractsVisible] = useSpaceSetting("native:sliceTractsVisible", true);
  const [sliceTractsOpacity, setSliceTractsOpacity] = useSpaceSetting("native:sliceTractsOpacity", .85);
  const [sliceTractsThickness, setSliceTractsThickness] = useSpaceSetting("native:sliceTractsThickness", 1);
  const [sliceTractsWidth, setSliceTractsWidth] = useSpaceSetting("native:sliceTractsWidth", 1.25);
  const [sliceTractsFade, setSliceTractsFade] = useSpaceSetting("native:sliceTractsFade", true);
  const [tractSliceImage, setTractSliceImage] = useState<{ canvas: HTMLCanvasElement; plane: Plane; index: number; thicknessVoxels: number } | null>(null);
  const receiveTractSliceImage = useCallback((canvas: HTMLCanvasElement | null, plane: Plane, index: number, thicknessVoxels: number) => {
    setTractSliceImage(canvas ? { canvas, plane, index, thicknessVoxels } : null);
  }, []);
  const receiveTractData = useCallback((id: string, data: TractogramData) => setTractData((current) => ({ ...current, [id]: data })), []);
  const reportTractError = useCallback((id: string, message: string) => setTractErrors((current) => ({ ...current, [id]: message })), []);
  const tractColor = useCallback((id: string, index: number) => tractColors[id] ?? ["#62d5c7", "#efb95f", "#de86b7", "#8cb6f1"][index % 4], [tractColors]);
  const tractLayers = useMemo(() => tractograms.map((entry, i) => ({
    id: entry.id, color: tractColor(entry.id, i), visible: tractVisibility[entry.id] !== false,
  })), [tractograms, tractColor, tractVisibility]);
  const hasVisibleTracts = tractograms.some((entry) => tractVisibility[entry.id] !== false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/import/tractograms", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load the tractogram list.");
        const data = await response.json();
        if (!controller.signal.aborted) setTractograms(data.results);
      }).catch((error) => { if (!controller.signal.aborted) reportTractError("library", String(error)); });
    return () => controller.abort();
  }, [tractRevision, revision, reportTractError]);
  useEffect(() => {
    const controller = new AbortController();
    setRgbError("");
    void (async () => {
      const response = await fetch("/api/import/rgb/status", { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error("Could not check RGB availability.");
      const metadata = (await response.json()).rgb;
      if (!metadata) return;
      const raw = await fetch("/api/import/viewer/native-rgb.bin?v=" + encodeURIComponent(metadata.version), { signal: controller.signal });
      if (!raw.ok) throw new Error("Could not load RGB image.");
      const data = new Uint8Array(await raw.arrayBuffer());
      if (data.length !== grid.shape.reduce((a, b) => a * b, 3)) throw new Error("RGB does not match the reference grid.");
      if (!controller.signal.aborted) {
        setRgb(data); setRgbName(metadata.source_file);
        if (rgbRevision > 0) setDisplayRgb(true);
      }
    })().catch((error) => { if (!controller.signal.aborted) setRgbError(error instanceof Error ? error.message : "RGB unavailable."); });
    return () => controller.abort();
  }, [grid, rgbRevision, revision]);
  const envelopeRequest = useRef<AbortController | null>(null);
  useEffect(() => () => envelopeRequest.current?.abort(), []);
  useEffect(() => () => { if (envelope) disposeEnvelope(envelope); }, [envelope]);
  const createEnvelope = useCallback(async (mode: "whole" | "plane" | "clip" = "whole") => {
    if (envelopePending) return;
    const controller = new AbortController();
    envelopeRequest.current = controller;
    setEnvelopePending(true); setEnvelopeError("");
    try {
      const response = await fetch("/api/import/envelope", { method: "POST", signal: controller.signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not create signal envelope.");
      const cacheKey = encodeURIComponent(revision + ":v2");
      const bytes = await fetch("/api/import/viewer/signal-envelope.glb?v=" + cacheKey, { signal: controller.signal });
      if (!bytes.ok) throw new Error("Could not load signal envelope.");
      const gltf = await new GLTFLoader().parseAsync(await bytes.arrayBuffer(), "");
      if (controller.signal.aborted) { disposeEnvelope(gltf.scene); return; }
      try {
        const response = await fetch("/api/import/viewer/signal-envelope-mask.bin?v=" + cacheKey, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load envelope support.");
        const mask = new Uint8Array(await response.arrayBuffer());
        if (mask.length !== grid.shape.reduce((a, b) => a * b, 1)) throw new Error("Envelope support does not match the native grid.");
        if (controller.signal.aborted) { disposeEnvelope(gltf.scene); return; }
        setEnvelopeMask(mask);
      } catch (error) { disposeEnvelope(gltf.scene); throw error; }
      gltf.scene.traverse((object) => {
        if (object instanceof Mesh) {
          if (!object.geometry.getAttribute("normal")) object.geometry.computeVertexNormals();
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) (material as Material).dispose();
          object.material = new MeshStandardMaterial({ color: "#acc3cb", roughness: 0.65 });
        }
      });
      setEnvelope(gltf.scene); setEnvelopeVisible(true); setRenderMode("surface"); onSlice3DModeChange(mode === "whole" ? "none" : mode);
    } catch (failure) {
      if (!controller.signal.aborted) setEnvelopeError(failure instanceof Error ? failure.message : "Envelope unavailable.");
    } finally { if (!controller.signal.aborted) setEnvelopePending(false); }
  }, [envelopePending, grid, revision, onSlice3DModeChange]);
  const initialEnvelopeRequested = useRef(false);
  useEffect(() => {
    if (!volume || initialEnvelopeRequested.current) return;
    initialEnvelopeRequested.current = true;
    void createEnvelope(surfaceMode);
  }, [volume, createEnvelope, surfaceMode]);
  const display = useRef<HTMLDivElement>(null);
  const index = indexes[plane], count = grid.shape[axes[plane]];
  const slabThicknessUm = useMemo(() => tractSliceSpacingMm(grid.affine_mm, plane) * sliceTractsThickness * 1000,
    [grid, plane, sliceTractsThickness]);
  useEffect(() => { onHoverRegion(null, true); onInspectRegion(null); }, [plane, index, onHoverRegion, onInspectRegion]);
  const changeIndex = (value: number) => onIndexChange(Math.max(0, Math.min(count - 1, value)));
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/import/viewer/native-volume.bin?v=" + encodeURIComponent(revision), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load the native volume.");
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength !== grid.shape.reduce((a, b) => a * b, 4)) throw new Error("Native volume size does not match its grid.");
        if (!controller.signal.aborted) setVolume(new Float32Array(bytes));
      }).catch((failure) => { if (!controller.signal.aborted) setError(String(failure)); });
    return () => controller.abort();
  }, [grid, revision]);
  const canvases = useMemo(() => volume ? Object.fromEntries((Object.keys(axes) as Plane[]).map((p) =>
    [p, sliceCanvas(volume, grid, p, indexes[p], window[0], window[1], { rgb: displayRgb ? rgb ?? undefined : undefined, regions: displayedRegions, overlay: atlasOverlay, selection, connectivity: signalLayers })])) as Record<Plane, HTMLCanvasElement> : null,
  [volume, grid, indexes, window, rgb, displayRgb, displayedRegions, atlasOverlay, selection, signalLayers]);
  useEffect(() => {
    if (!display.current || !canvases) return;
    display.current.replaceChildren(canvases[plane]);
  }, [canvases, plane]);
  const center = useMemo(() => {
    const matrix = new Matrix4().set(...grid.affine_mm.flat() as Parameters<Matrix4["set"]>);
    return new Vector3(...grid.shape.map((v) => (v - 1) / 2) as [number, number, number]).applyMatrix4(matrix);
  }, [grid]);
  const extent = Math.max(...grid.shape.map((v, i) => v * grid.spacing_mm[i]));
  const defaultCameraPosition = useMemo<[number, number, number]>(() => [extent, -extent, extent], [extent]);
  const inverseNative = useMemo(() => new Matrix4().set(...grid.affine_mm.flat() as Parameters<Matrix4["set"]>).invert(), [grid]);
  const gesture = useRef({ x: 0, y: 0, button: -1, dragged: true });
  const clipping = useMemo(() => renderMode === "surface" && surfaceMode === "clip"
    ? nativeClippingPlane(grid.affine_mm, grid.shape, axes[plane], index, flipClip) : null,
  [grid, plane, index, flipClip, renderMode, surfaceMode]);
  const volumeClipping = useMemo(() => clipping ?? new VolumeClippingPlane(), [clipping]);
  const surfaceSlice = useMemo(() => {
    if (!volume || !envelopeMask || renderMode !== "surface" || surfaceMode === "whole") return null;
    const canvas = sliceCanvas(volume, grid, plane, index, window[0], window[1], { mask: envelopeMask, rgb: displayRgb ? rgb ?? undefined : undefined, regions: displayedRegions, overlay: atlasOverlay, selection, connectivity: signalLayers });
    if (sliceTractsVisible && tractSliceImage?.plane === plane && tractSliceImage.index === index && tractSliceImage.thicknessVoxels === sliceTractsThickness) {
      const context = canvas.getContext("2d")!;
      // Preserve the cut face's alpha: intersections cannot extend beyond the envelope.
      context.globalCompositeOperation = "source-atop";
      context.drawImage(tractSliceImage.canvas, 0, 0);
      context.globalCompositeOperation = "source-over";
    }
    return canvas;
  }, [volume, envelopeMask, grid, plane, index, window, displayedRegions, atlasOverlay, selection, renderMode, surfaceMode, rgb, displayRgb, tractSliceImage, sliceTractsVisible, sliceTractsThickness, signalLayers]);
  const [width, height] = sliceSize(grid.shape, plane);
  const [horizontal, vertical] = plane === "sagittal" ? [1, 2] : plane === "coronal" ? [0, 2] : [0, 1];
  const aspect = width * grid.spacing_mm[horizontal] / (height * grid.spacing_mm[vertical]);
  const pickSliceRegion = (clientX: number, clientY: number) => {
    if (!atlas || checkingRegistration) return null;
    const bounds = display.current?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return null;
    const column = Math.floor((clientX - bounds.left) / bounds.width * width);
    const row = Math.floor((clientY - bounds.top) / bounds.height * height);
    if (column < 0 || row < 0 || column >= width || row >= height) return null;
    const [x, y, z] = sliceVoxel(grid.shape, plane, index, column, row);
    const offset = (x * grid.shape[1] + y) * grid.shape[2] + z;
    const id = atlas.labels[offset];
    const hemisphere: Hemisphere = hemispheres?.[offset] === 1 ? "left" : hemispheres?.[offset] === 2 ? "right" : "both";
    return id ? { id, hemisphere } : null;
  };
  const pickSceneRegion = (event: ThreeEvent<MouseEvent | PointerEvent>) => !atlas || !hemispheres || checkingRegistration ? null
    : pickNativeRegion(event.intersections, event.ray.direction, {
      labels: atlas.labels, shape: grid.shape, spacing: grid.spacing_mm, inverse: inverseNative, center,
      clipping, wholeBrainVisible, isolated: Boolean(isolatedRegions), mask: envelopeMask, structures: structuresById,
      hemispheres: hemispheres ?? undefined,
    });
  const clearNativeHover = () => { onHoverRegion(null, true); onInspectRegion(null); };
  return <div className="native-workspace">
    <Workspace resetRevision={workspaceResetRevision}>
      <section className={`viewer native-viewer-panel${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`} aria-label="Native image in 3D">
        <aside className="viewer-sidebar" aria-label="3D view settings">
          <ViewerSidebarHeader collapsed={sidebarCollapsed} onToggle={() => onSidebarCollapsedChange(!sidebarCollapsed)}
            onCenter={onCenterCamera} />
          {!sidebarCollapsed && <div className="viewer-sidebar-content native-sidebar-content">
            <ViewerDisplayControls mode={renderMode === "surface" ? surfaceMode === "whole" ? "none" : surfaceMode : null}
              disabled={envelopePending || !volume}
              onModeChange={(mode) => {
                const next = mode === "none" ? "whole" : mode;
                if (!envelope) void createEnvelope(next);
                else { setRenderMode("surface"); onSlice3DModeChange(mode); }
              }}
              direction={clipDirection} onDirectionChange={onClipDirectionChange}
              sideLabels={{ negative: plane === "coronal" ? "Anterior" : plane === "sagittal" ? "Right" : "Superior",
                positive: plane === "coronal" ? "Posterior" : plane === "sagittal" ? "Left" : "Inferior" }}
              opacity={envelopeOpacity} onOpacityChange={onEnvelopeOpacityChange}
              opacityVisible={Boolean(envelope && (renderMode === "inspection" || surfaceMode === "clip" || hasVisibleTracts || regions3D.length > 0))} />
            {envelopePending && <p className="native-surface-status" role="status">Preparing surface…</p>}
            {Object.entries(tractErrors).map(([id, message]) => <p key={id} role="alert" className="native-envelope-error">{message}</p>)}
            <ViewerAdvancedControls>
              <div className="native-inspection">
                <label title="Display-only envelope, not a validated brain mask."><input type="checkbox" checked={renderMode === "inspection"} disabled={!envelope}
                  onChange={(event) => setRenderMode(event.currentTarget.checked ? "inspection" : "surface")} />Inspect signal envelope</label>
                {renderMode === "inspection" && <>
                  <label><input type="checkbox" checked={planesVisible} onChange={(event) => setPlanesVisible(event.currentTarget.checked)} />Slice planes</label>
                  {envelope && <label><input type="checkbox" checked={envelopeVisible} onChange={(event) => setEnvelopeVisible(event.currentTarget.checked)} />Signal envelope</label>}
                </>}
              </div>
            </ViewerAdvancedControls>
            {envelopeError && <p className="native-envelope-error" role="alert">{envelopeError}</p>}
            {registrationRevision && regionSidebar}
          </div>}
        </aside>
        <div className="native-scene-stack">
          {tractograms.length > 0 && <section className="native-tractograms" aria-label="Tractogram controls">
            <div className="native-tract-toolbar-heading">
              <strong>Tractograms <span>({tractograms.length})</span></strong>
              <label className="native-tract-color-mode">Color
                <select value={tractColorMode} onChange={(event) => setTractColorMode(event.currentTarget.value as TractColorMode)}>
                  <option value="direction">Local direction</option><option value="bundle">Bundle</option>
                </select>
              </label>
              <div className="native-tract-color-legend" hidden={tractColorMode !== "direction"} title="Local orientation in physical RAS coordinates, not direction of travel.">
                <span><i style={{ background: "#ff0000" }} />L / R</span><span><i style={{ background: "#00ff00" }} />A / P</span><span><i style={{ background: "#0000ff" }} />S / I</span>
              </div>
              <label className="native-tract-full-toggle" title="Keep full streamlines in Clipped brain mode.">
                <input type="checkbox" checked={fullStreamlines} onChange={(event) => setFullStreamlines(event.currentTarget.checked)} />
                Full streamlines
              </label>
            </div>
            <div className="native-tractogram-list">
              {tractograms.map((entry, index) => <div className="native-tractogram-row" key={entry.id}>
                <input type="checkbox" aria-label={`Show ${entry.name}`} checked={tractVisibility[entry.id] !== false}
                  onChange={(event) => { const checked = event.currentTarget.checked; setTractVisibility((current) => ({ ...current, [entry.id]: checked })); }} />
                {tractColorMode === "direction" ? <span className="native-tract-direction-swatch" aria-hidden="true" /> : <input type="color" aria-label={`Colour for ${entry.name}`} value={tractColor(entry.id, index)}
                  onChange={(event) => { const color = event.currentTarget.value; setTractColors((current) => ({ ...current, [entry.id]: color })); }} />}
                <div title={entry.source_file}><strong>{entry.name}</strong><small>{entry.streamline_count.toLocaleString()} trajectories</small></div>
              </div>)}
            </div>
          </section>}
        <div className="native-scene" onPointerLeave={clearNativeHover}
          onPointerDownCapture={(event) => { gesture.current = { x: event.clientX, y: event.clientY, button: event.button, dragged: false }; clearNativeHover(); }}
          onPointerMoveCapture={(event) => { if (Math.hypot(event.clientX - gesture.current.x, event.clientY - gesture.current.y) > 4) gesture.current.dragged = true; }}
          onPointerUpCapture={(event) => { if (Math.hypot(event.clientX - gesture.current.x, event.clientY - gesture.current.y) > 4) gesture.current.dragged = true; }}
          onPointerCancelCapture={() => { gesture.current.dragged = true; }} onContextMenu={(event) => event.preventDefault()}>
        {canvases ? <Canvas frameloop="demand" gl={{ localClippingEnabled: true, stencil: true }} camera={{ position: defaultCameraPosition, up: [0, 0, 1], near: extent / 1000, far: extent * 20, fov: 40 }}
          onPointerMissed={(event) => { if (!checkingRegistration && !gesture.current.dragged && gesture.current.button === 0) onSelectRegion(null, true, event.shiftKey); }}>
          {renderMode === "surface" ? <>
            <ambientLight intensity={0.18} />
            <hemisphereLight args={["#d8f0e2", "#18201c", 0.55]} position={[0, 0, extent]} />
            <directionalLight position={[extent, -extent, extent]} intensity={2.5} />
            <directionalLight color="#7ea6d8" position={[-extent, extent, -extent]} intensity={0.9} />
          </> : <><ambientLight intensity={1.3} /><directionalLight position={[extent, -extent, extent]} intensity={2} /></>}
          <group onPointerMove={(event) => {
            event.stopPropagation();
            if (event.buttons) { clearNativeHover(); return; }
            const pick = pickSceneRegion(event);
            onHoverRegion(pick?.id ?? null, pick?.detailed ?? true, pick?.hemisphere); onInspectRegion(pick?.id ?? null);
          }} onPointerOut={(event) => { if (!event.intersections.length) clearNativeHover(); }}
            onClick={(event) => {
              if (!hemispheres || checkingRegistration || gesture.current.dragged || gesture.current.button !== 0) return;
              event.stopPropagation();
              const pick = pickSceneRegion(event);
              onSelectRegion(pick?.id ?? null, pick?.detailed ?? true, event.shiftKey, pick?.hemisphere);
            }}>
          {envelope && wholeBrainVisible && !isolatedRegions && (renderMode === "surface" || envelopeVisible) &&
            <SignalEnvelope scene={envelope} opacity={renderMode === "surface" && surfaceMode !== "clip" && !hasVisibleTracts && regions3D.length === 0 ? 1 : envelopeOpacity} surface={renderMode === "surface"} clipping={clipping} />}
          {tractograms.map((entry, index) => <NativeTractogramLines key={entry.id} entry={entry}
            visible={!isolatedRegions && tractVisibility[entry.id] !== false} color={tractColor(entry.id, index)} clipping={fullStreamlines ? null : clipping}
            colorMode={tractColorMode} renderOrder={10 + index} onError={reportTractError} onData={receiveTractData} />)}
          {atlas && !checkingRegistration && regions3D.map((entry) => <NativeSelectedRegion key={regionSelectionKey(entry)} id={entry.id} hemisphere={entry.hemisphere}
            highlighted={highlightedKeys.has(regionSelectionKey(entry))} color={regionColors.get(entry.id) ?? "#a2aaa5"}
            revision={registrationRevision} clipping={clipping} onStatus={reportRegionStatus} />)}
          {!isolatedRegions && surfaceSlice && <SlicePlane canvas={surfaceSlice} grid={grid} plane={plane} index={index} center={center} clipping={clipping} masked />}
          {!isolatedRegions && renderMode === "inspection" && planesVisible && (Object.keys(axes) as Plane[]).map((p) => <SlicePlane key={p} canvas={canvases[p]} grid={grid} plane={p} index={indexes[p]} center={center} />)}
          </group>
          {connectivity && connectivityCompatible && !checkingRegistration && <>
            <LayeredAtlasRenderer overlayVisible={false} connectivityVisible />
            <group matrix={connectivityBox} matrixAutoUpdate={false}>
              {connectivity.projectionUrl && <ConnectivityVolume url={connectivity.projectionUrl} shape={grid.shape} spacingMm={1} clipEnabled={Boolean(clipping)} clippingPlane={volumeClipping} opacity={connectivity.opacity} threshold={connectivity.threshold} lowColor="#159447" highColor="#fffde8" />}
              {connectivity.injectionUrl && <ConnectivityVolume url={connectivity.injectionUrl} shape={grid.shape} spacingMm={1} clipEnabled={Boolean(clipping)} clippingPlane={volumeClipping} opacity={connectivity.opacity} threshold={connectivity.threshold} lowColor="#ff3f2e" highColor="#fff0d8" renderOrder={11} />}
            </group>
          </>}
          <ViewerPerformanceProbe view="native" />
          <ViewerOrbitControls source="native" views={cameraViews} revision={revision} resetRevision={cameraResetRevision}
            defaultPosition={defaultCameraPosition} minDistance={extent / 10} maxDistance={extent * 5} enableDamping={false} />
        </Canvas> : <p role="status">{error || "Loading native volume…"}</p>}
        {atlas && !checkingRegistration && regions3D.some((entry) => regionStatuses[regionSelectionKey(entry)]) && <div className="native-region-status" role="status">
          {regions3D.map((entry) => regionStatuses[regionSelectionKey(entry)]).find((message) => message && !message.startsWith("Loading")) ?? "Loading regions..."}
        </div>}
        {atlas && !checkingRegistration && previewRegionId !== null && !availableIds.has(previewRegionId) && <div className="native-region-status" role="status">Region not present in this image.</div>}
        </div>
        </div>
      </section>
      <section className="native-slices" aria-label="Native image slices">
        <header><strong title={`${name}\nNative space: ${grid.shape.join(" × ")}\n${grid.spacing_mm.map((s) => (s * 1000).toFixed(1)).join(" × ")} µm`}>{name}</strong>
          {grid.assumed_mm && <details className="native-unit-notice">
            <summary aria-label="Spatial units warning" title="Units unspecified in NIfTI: assuming millimetres."><TriangleAlert size={15} aria-hidden="true" /></summary>
            <p>Units unspecified in NIfTI: assuming millimetres. Check the source image before interpreting distances or volumes.</p>
          </details>}
          <span>Index {index + 1} / {count}</span></header>
        <div className="native-plane-tabs" role="tablist" aria-label="Slice orientation">{(Object.keys(axes) as Plane[]).map((p) =>
          <button role="tab" aria-selected={plane === p} key={p} onClick={() => onPlaneChange(p)}>{labels[p]}</button>)}</div>
        <SliceSettings>
        <SliceSettingsSection id="image" label="Image" controls={rgb ? <label className="native-image-choice">Image<select aria-label="Displayed image"
            value={displayRgb ? "rgb" : "reference"} onChange={(event) => setDisplayRgb(event.currentTarget.value === "rgb")}>
            <option value="reference">{grid.fa ? "FA" : grid.image_kind === "rgb" ? "RGB intensity (display only)" : "Reference image"}</option>
            <option value="rgb">RGB</option>
          </select></label> : undefined}>
          {atlas && <button type="button" data-tour="check-registration" className={`comparison-toggle${checkingRegistration ? " is-active" : ""}`}
            aria-pressed={checkingRegistration} onClick={() => setCheckingRegistration((value) => !value)}>
            {checkingRegistration ? "Close registration check" : "Check registration"}
          </button>}
          {atlas && checkingRegistration && <RegistrationBlendControls blend={atlasBlend} onChange={setAtlasBlend} referenceLabel={displayRgb ? "RGB" : "Reference image"} />}
          {!displayRgb && <div className="native-window-controls" role="group" aria-label="Intensity window">
            <label>Min<CompactNumberInput value={window[0]} onChange={(value) => { if (value < window[1]) setWindow([value, window[1]]); }} /></label>
            <label>Max<CompactNumberInput value={window[1]} onChange={(value) => { if (value > window[0]) setWindow([window[0], value]); }} /></label>
          </div>}
          {displayRgb && <p className="native-rgb-name" title={rgbName}>{rgbName}</p>}
        </SliceSettingsSection>
        {atlas && !checkingRegistration && <div className="slice-layer-controls" aria-label="Slice overlays">
          <SliceLayerToggle checked={annotationsVisible} onChange={onAnnotationsVisibleChange} />
        </div>}
        {connectivityControls && <SliceSettingsSection id="connectivity" label="Connectivity" controls={onConnectivityVisibleChange ?
          <label><input type="checkbox" checked={Boolean(connectivityVisible)} onChange={(event) => onConnectivityVisibleChange(event.currentTarget.checked)} />Connectivity</label> : undefined}>
          {connectivityControls}
        </SliceSettingsSection>}
        {tractograms.length > 0 && <SliceSettingsSection id="tractograms" label="Tractograms" controls={
          <label><input type="checkbox" checked={sliceTractsVisible} onChange={(event) => setSliceTractsVisible(event.currentTarget.checked)} />Tractograms</label>}>
          <div className="native-tract-slice-controls">
          <label htmlFor="slice-tract-opacity">Opacity <output>{Math.round(sliceTractsOpacity * 100)}%</output></label>
          <input id="slice-tract-opacity" className="viewer-range" aria-label="Slice tractogram opacity" type="range" min={.1} max={1} step={.05}
            style={{ "--range-progress": `${(sliceTractsOpacity - .1) / .9 * 100}%` } as CSSProperties}
            value={sliceTractsOpacity} disabled={!sliceTractsVisible} onChange={(event) => setSliceTractsOpacity(event.currentTarget.valueAsNumber)} />
          <div className="native-tract-slice-settings">
            <label title="Full thickness centered on the slice. Shows nearby trajectory segments, not a density map.">Slice thickness
              <input aria-label="Tractogram slab thickness in voxels" type="number" min={1} max={10} step={1} value={sliceTractsThickness} disabled={!sliceTractsVisible}
                onChange={(event) => { const value = event.currentTarget.valueAsNumber; if (Number.isFinite(value)) setSliceTractsThickness(Math.max(1, Math.min(10, Math.round(value)))); }} />
              <span>vox</span><output className="native-tract-slab-size">{slabThicknessUm.toFixed(1)} µm</output>
            </label>
            <label title="Line width in image pixels; scales with image zoom.">Width
              <input aria-label="Slice tractogram line width" className="viewer-range" type="range" min={.5} max={3} step={.25} value={sliceTractsWidth} disabled={!sliceTractsVisible}
                style={{ "--range-progress": `${(sliceTractsWidth - .5) / 2.5 * 100}%` } as CSSProperties}
                onChange={(event) => setSliceTractsWidth(event.currentTarget.valueAsNumber)} /><output>{sliceTractsWidth.toFixed(2)} px</output>
            </label>
            <label title="Darken segments farther from the slice plane; opacity stays unchanged."><input type="checkbox" checked={sliceTractsFade} disabled={!sliceTractsVisible}
              onChange={(event) => setSliceTractsFade(event.currentTarget.checked)} />Fade with distance</label>
          </div>
        </div></SliceSettingsSection>}
        </SliceSettings>
        {connectivity && !connectivityCompatible && <p className="native-envelope-error" role="alert">Mapped connectivity uses a different grid. Recalculate its projection from Connectivity.</p>}
        {connectivityError && <p className="native-envelope-error" role="alert">{connectivityError}</p>}
        {atlasError && <p role="alert" className="native-envelope-error">{atlasError}</p>}
        {hemisphereError && <p role="alert" className="native-envelope-error">{hemisphereError}</p>}
        {registrationRevision && !hemispheres && !hemisphereError && <p className="native-rgb-name" role="status">Preparing registered hemispheres...</p>}
        {rgbError && <p className="native-envelope-error" role="alert">{rgbError}</p>}
        <SliceViewport zoomEnabled className="native-slice-image"
          onWheel={(event) => { if (!event.ctrlKey && event.deltaY) { event.preventDefault(); changeIndex(index + Math.sign(event.deltaY)); } }}
          interactionProps={{
          onPointerMove: (event) => {
            if (event.buttons) return;
            const pick = pickSliceRegion(event.clientX, event.clientY);
            onHoverRegion(pick?.id ?? null, true, pick?.hemisphere); onInspectRegion(pick?.id ?? null);
          },
          onPointerLeave: () => { onHoverRegion(null, true); onInspectRegion(null); },
          onClick: (event) => {
            if ((event.target as HTMLElement).closest("button")) return;
            if (!atlas || !hemispheres || checkingRegistration) return;
            const pick = pickSliceRegion(event.clientX, event.clientY);
            onSelectRegion(pick?.id ?? null, true, event.shiftKey, pick?.hemisphere);
          } }}>
          <div className="native-canvas-fit" style={{
            width: `min(94cqw, ${94 * aspect}cqh)`, height: `min(94cqh, ${94 / aspect}cqw)`,
          }}>
            <div ref={display} className="native-anatomy-canvas" />
            {tractograms.length > 0 && <NativeTractSliceOverlay sources={tractData} grid={grid} plane={plane} index={index}
              layers={tractLayers} colorMode={tractColorMode} onCanvasChange={receiveTractSliceImage}
              enabled={sliceTractsVisible} opacity={sliceTractsOpacity} onError={reportTractError}
              thicknessVoxels={sliceTractsThickness} lineWidth={sliceTractsWidth} depthFade={sliceTractsFade} />}
          </div>
          {directions[plane].map((label, i) => <span key={i} className={`native-direction native-direction-${i}`}>{label}</span>)}
        </SliceViewport>
        <footer><label htmlFor="native-position">{labels[plane]} position</label><input id="native-position" className="viewer-range" type="range" min={0} max={count - 1} value={index}
          style={{ "--range-progress": `${index / Math.max(1, count - 1) * 100}%` } as CSSProperties}
          onChange={(e) => changeIndex(e.currentTarget.valueAsNumber)} /></footer>
      </section>
    </Workspace>
  </div>;
}
