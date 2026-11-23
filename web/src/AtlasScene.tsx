import {
  memo,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type MutableRefObject,
} from "react";
import { Canvas, type ThreeEvent, useThree } from "@react-three/fiber";
import { Environment, Html, OrbitControls, useGLTF } from "@react-three/drei";
import { MOUSE, Plane, SRGBColorSpace, Vector3 } from "three";

import ConnectivityVolume from "./ConnectivityVolume";
import { connectivityCutMask } from "./cutSurfaceMask";
import ExperimentMarkers from "./ExperimentMarkers";
import { clearConnectivityVolumeCache } from "./connectivityVolumeCache";
import { previewSelectionHemisphere, selectionHemisphere, type SelectedRegion } from "./regionSelection";
import type { Hemisphere } from "./regionSelection";
import { atlasPointHemisphere } from "./hemisphereGeometry";
import { atlasSurfaceLocation, slicePixel, sliceRegionAt, visibleSceneHit, type SceneHit } from "./scenePicking";
import { loadConnectivityPixels, type ConnectivityPixels } from "./connectivitySliceCache";
import {
  AtlasRegion as AtlasRegionMesh,
  DetailedAtlasRegion as DetailedAtlasRegionMesh,
  SubjectBrain as SubjectBrainMesh,
  SubjectDetailedRegion as SubjectDetailedRegionMesh,
  SubjectRegion as SubjectRegionMesh,
  WholeBrain as WholeBrainMesh,
} from "./BrainMeshes";
import {
  AtlasSlicePlane as AtlasSlicePlaneView,
  AtlasSliceSection as AtlasSliceSectionView,
  LayeredAtlasRenderer as LayeredAtlasRendererView,
  ResponsiveCamera as ResponsiveCameraView,
} from "./SceneSupport";
import type { ConnectivitySearchResult, ImportedManifest } from "./data";
import {
  ALLEN_SCENE_SCALE,
  SUBJECT_SCENE_SCALE,
  ATLAS_SIZE_MM,
  MESH_CENTER_MM,
  REGION_BY_ID,
  REGIONS,
  SLICE_PLANES,
  resolutionMm,
  sliceUrl,
  type ClipDirection,
  type Slice3DMode,
  type SlicePlane,
  type SliceResolution,
} from "./atlas";
import { subjectSlice3DUrl } from "./viewerUrls";
import { detailedAnnotationMaskUrl, type DetailedAnnotationStructure } from "./detailedAnnotations";

export type ViewerSource = "allen" | "subject";

function AnatomicalMarkers() {
  const directions = [
    { label: "A", name: "Anterior", axis: 0, high: false },
    { label: "P", name: "Posterior", axis: 0, high: true },
    { label: "D", name: "Dorsal", axis: 1, high: false },
    { label: "V", name: "Ventral", axis: 1, high: true },
    { label: "L", name: "Left", axis: 2, high: false },
    { label: "R", name: "Right", axis: 2, high: true },
  ];
  return directions.map(({ label, name, axis, high }) => {
    const position = ATLAS_SIZE_MM.map((size, index) => size / 2 - MESH_CENTER_MM[index]) as [number, number, number];
    position[axis] = (high ? ATLAS_SIZE_MM[axis] + 0.6 : -0.6) - MESH_CENTER_MM[axis];
    return <Html key={label} position={position} center zIndexRange={[2, 0]} style={{ pointerEvents: "none", userSelect: "none" }}>
      <span aria-label={name} style={{ color: "#c0dae0", fontSize: 12, fontWeight: 700, textShadow: "0 1px 3px #000" }}>{label}</span>
    </Html>;
  });
}

type SavedCameraView = {
  position: [number, number, number];
  target: [number, number, number];
};

type CameraViewStore = Record<ViewerSource, SavedCameraView | null>;

function IndependentOrbitControls({
  source,
  views,
  resetRevision,
}: {
  source: ViewerSource;
  views: MutableRefObject<CameraViewStore>;
  resetRevision: number;
}) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const { camera } = useThree();
  const lastReset = useRef(resetRevision);

  useEffect(() => {
    if (lastReset.current !== resetRevision) {
      views.current[source] = null;
      lastReset.current = resetRevision;
    }
    const saved = views.current[source];
    const position = saved?.position ?? [15, 13, 16];
    const target = saved?.target ?? [0, 0, 0];
    camera.position.set(...position);
    controls.current?.target.set(...target);
    controls.current?.update();
  }, [camera, source, views, resetRevision]);

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enablePan
      minDistance={8}
      maxDistance={50}
      dampingFactor={0.08}
      mouseButtons={{
        LEFT: MOUSE.ROTATE,
        MIDDLE: MOUSE.PAN,
        RIGHT: MOUSE.PAN,
      }}
      onChange={() => {
        if (!controls.current) return;
        views.current[source] = {
          position: camera.position.toArray() as [number, number, number],
          target: controls.current.target.toArray() as [number, number, number],
        };
      }}
    />
  );
}

function AtlasScene({
  cameraResetRevision,
  activePlane,
  annotationRevision,
  baseOpacity,
  clipDirection,
  connectivityInjectionCenter,
  connectivityInjectionUrl,
  connectivityInjectionRadius,
  connectivityOpacity,
  connectivityVolumeCenter,
  connectivityProjectionUrl,
  connectivityThreshold,
  connectivitySliceProjectionSrc,
  connectivitySliceInjectionSrc,
  sliceAnnotationOutlineSrc,
  sliceRegionColorsVisible,
  connectivityVolumeSpacingMm,
  connectivityVolumeShape,
  detailedRegion,
  sliceDetailedMaskSrc,
  sliceMaskValueToRegionId,
  onInspectSliceRegion,
  onSelectSliceRegion,
  selectedDetailedRegions = [],
  selectedMajorRegionIds = [],
  regionSelections = [],
  hoverHemisphere = "both",
  hoverPreviewId = null,
  isolatedRegionSelections = [],
  experimentExplorerActive,
  experiments,
  hoveredExperimentId,
  selectedExperimentId,
  onHoverExperiment,
  onSelectExperiment,
  hoveredRegionId,
  importedManifest,
  isolatedRegionId,
  onHoverRegion,
  onHoverDetailedRegion,
  onInspectRegion,
  onSelectRegion,
  onSelectDetailedRegion,
  persistentDetailedRegions,
  selectedRegionId,
  selectionLocked,
  source,
  subjectRevision,
  subjectRegionsAvailable,
  slice3DMode,
  sliceIndex,
  sliceResolution,
  visibility,
  wholeBrainVisible,
}: {
  cameraResetRevision: number;
  activePlane: SlicePlane;
  annotationRevision: string | null;
  baseOpacity: number;
  clipDirection: ClipDirection;
  connectivityInjectionCenter?: [number, number, number];
  connectivityInjectionUrl?: string;
  connectivityInjectionRadius: number;
  connectivityOpacity: number;
  connectivityVolumeCenter?: [number, number, number];
  connectivityProjectionUrl?: string;
  connectivityThreshold: number;
  connectivitySliceProjectionSrc?: string;
  connectivitySliceInjectionSrc?: string;
  sliceAnnotationOutlineSrc?: string;
  sliceRegionColorsVisible: boolean;
  connectivityVolumeSpacingMm: number | [number, number, number];
  connectivityVolumeShape?: [number, number, number];
  detailedRegion: DetailedAnnotationStructure | null;
  sliceDetailedMaskSrc?: string;
  sliceMaskValueToRegionId?: ReadonlyMap<number, number>;
  onInspectSliceRegion: (regionId: number | null) => void;
  onSelectSliceRegion: (regionId: number | null, additive?: boolean, hemisphere?: Hemisphere) => void;
  selectedDetailedRegions?: DetailedAnnotationStructure[];
  selectedMajorRegionIds?: number[];
  regionSelections?: SelectedRegion[];
  hoverHemisphere?: Hemisphere;
  hoverPreviewId?: number | null;
  isolatedRegionSelections?: SelectedRegion[];
  experimentExplorerActive: boolean;
  experiments: ConnectivitySearchResult[];
  hoveredExperimentId: number | null;
  selectedExperimentId: number | null;
  onHoverExperiment: (experiment: ConnectivitySearchResult | null) => void;
  onSelectExperiment: (experiment: ConnectivitySearchResult | null) => void;
  hoveredRegionId: number | null;
  importedManifest: ImportedManifest | null;
  isolatedRegionId: number | null;
  onHoverRegion: (regionId: number | null, hemisphere?: Hemisphere) => void;
  onHoverDetailedRegion: (regionId: number | null) => void;
  onInspectRegion: (regionId: number | null) => void;
  onSelectRegion: (regionId: number | null, additive?: boolean, hemisphere?: Hemisphere) => void;
  onSelectDetailedRegion: (regionId: number | null, additive?: boolean, hemisphere?: Hemisphere) => void;
  persistentDetailedRegions: DetailedAnnotationStructure[];
  selectedRegionId: number | null;
  selectionLocked: boolean;
  source: ViewerSource;
  subjectRevision: string | null;
  subjectRegionsAvailable: boolean;
  slice3DMode: Slice3DMode;
  sliceIndex: number;
  sliceResolution: SliceResolution;
  visibility: Record<number, boolean>;
  wholeBrainVisible: boolean;
}) {
  const cameraViews = useRef<CameraViewStore>({ allen: null, subject: null });
  const subjectHoverTimer = useRef<number | null>(null);
  const subjectPickSequence = useRef(0);
  const clickPickSequence = useRef(0);
  const pointerGesture = useRef({ x: 0, y: 0, button: -1, dragged: true });
  const pressedExperiment = useRef<ConnectivitySearchResult | null>(null);
  const cutImageSrc = source === "subject" ? subjectSlice3DUrl(activePlane, sliceIndex, subjectRevision) : sliceUrl(activePlane, sliceIndex, sliceResolution);
  const cutKey = `${cutImageSrc}|${sliceDetailedMaskSrc}`;
  const [cutPixels, setCutPixels] = useState<{ key: string; image: ConnectivityPixels; mask: ConnectivityPixels | null } | null>(null);
  useEffect(() => {
    if (slice3DMode !== "clip") return;
    const controller = new AbortController();
    void Promise.all([
      loadConnectivityPixels(cutImageSrc, controller.signal),
      sliceDetailedMaskSrc ? loadConnectivityPixels(sliceDetailedMaskSrc, controller.signal) : Promise.resolve(null),
    ]).then(([image, mask]) => {
      if (!controller.signal.aborted) setCutPixels({ key: cutKey, image, mask });
    }).catch(() => {});
    return () => controller.abort();
  }, [cutImageSrc, cutKey, sliceDetailedMaskSrc, slice3DMode]);
  const currentCutPixels = cutPixels?.key === cutKey ? cutPixels : null;
  useLayoutEffect(() => {
    clickPickSequence.current += 1;
    subjectPickSequence.current += 1;
  }, [cutKey, source, slice3DMode]);
  useEffect(() => () => clearConnectivityVolumeCache(), []);
  useLayoutEffect(() => {
    clearConnectivityVolumeCache("/api/connectivity/native-viewer/");
  }, [subjectRevision]);
  const clippingPlane = useMemo(() => {
    const plane = new Plane();
    const offset = importedManifest
      ? (sliceIndex - (importedManifest.slice_counts[activePlane] - 1) / 2) *
        importedManifest.planes[activePlane].spacing_mm
      : sliceIndex * resolutionMm(sliceResolution) - SLICE_PLANES[activePlane].meshCenterMm;
    const normal =
      activePlane === "coronal"
        ? new Vector3(1, 0, 0)
        : activePlane === "sagittal"
          ? new Vector3(0, 0, 1)
          : new Vector3(0, 1, 0);
    const point =
      activePlane === "coronal"
        ? new Vector3(offset, 0, 0)
        : activePlane === "sagittal"
          ? new Vector3(0, 0, offset)
          : new Vector3(0, offset, 0);

    if (clipDirection === "negative") {
      normal.multiplyScalar(-1);
    }
    normal.y *= -1;
    point.y *= -1;
    if (source === "allen") {
      normal.z *= -1;
      point.z *= -1;
    }
    return plane.setFromNormalAndCoplanarPoint(normal, point);
  }, [activePlane, clipDirection, importedManifest, sliceIndex, sliceResolution, source]);
  const detailedRegionIsMajor = detailedRegion !== null && REGION_BY_ID.has(detailedRegion.id);
  const highlightedMajorIds = new Set(selectedMajorRegionIds);
  for (const structure of selectedDetailedRegions) if (REGION_BY_ID.has(structure.id)) highlightedMajorIds.add(structure.id);
  const contextActive =
    slice3DMode === "clip" || selectionLocked || selectedRegionId !== null || detailedRegion !== null;
  const pointerInteractionLocked = slice3DMode === "clip";
  const depthContextActive =
    contextActive || experimentExplorerActive || connectivityProjectionUrl !== undefined || connectivityInjectionUrl !== undefined || connectivityInjectionCenter !== undefined;
  const sceneRegionId = detailedRegion && !detailedRegionIsMajor
    ? null
    : hoveredRegionId ?? selectedRegionId;
  const hemisphereForRegion = (regionId: number, hovered = false) => {
    const selected = regionSelections.some((entry) => entry.id === regionId);
    const side = selectionHemisphere(selected ? regionSelections : isolatedRegionSelections, regionId);
    if (!hovered || hoverPreviewId !== regionId) return side;
    return previewSelectionHemisphere(selected ? side : null, hoverHemisphere);
  };
  const hemisphereFromEvent = (event: { intersections: ThreeEvent<PointerEvent>["intersections"]; point: Vector3 }, regionId: number | null) => {
    const hit = event.intersections.find((intersection) => intersection.object.userData.regionId === regionId);
    return atlasPointHemisphere((hit?.point ?? event.point).z);
  };

  const regionFromEvent = (event: {
    intersections: ThreeEvent<PointerEvent>["intersections"];
  }) => {
    const hitRegionIds = event.intersections
      .map((intersection) => intersection.object.userData.regionId as number | undefined)
      .filter((regionId): regionId is number => regionId !== undefined);
    const opaqueRegionId = hitRegionIds.find(
      (regionId) => REGION_BY_ID.get(regionId)?.opacity === undefined,
    );
    return opaqueRegionId ?? hitRegionIds[0] ?? null;
  };

  const subjectPickFromEvent = (event: ThreeEvent<PointerEvent | MouseEvent>) => {
    const intersection = event.intersections.find(
      (candidate) => candidate.object.userData.subjectBrain === true,
    );
    if (!intersection) return null;
    const point = intersection.point;
    const direction = event.ray.direction;
    return {
      point: [point.x, -point.y, point.z] as [number, number, number],
      direction: [direction.x, -direction.y, direction.z] as [number, number, number],
    };
  };

  const requestSubjectRegion = async (pick: NonNullable<ReturnType<typeof subjectPickFromEvent>>) => {
    const parameters = new URLSearchParams({
      x: String(pick.point[0]),
      y: String(pick.point[1]),
      z: String(pick.point[2]),
      dx: String(pick.direction[0]),
      dy: String(pick.direction[1]),
      dz: String(pick.direction[2]),
    });
    try {
      const response = await fetch(`/api/allen-registration/pick?${parameters}`);
      if (!response.ok) return null;
      const payload = await response.json() as { regionId?: number | null };
      return typeof payload.regionId === "number" ? payload.regionId : null;
    } catch {
      return null;
    }
  };

  useEffect(() => () => {
    if (subjectHoverTimer.current !== null) window.clearTimeout(subjectHoverTimer.current);
    clickPickSequence.current += 1;
    subjectPickSequence.current += 1;
  }, []);

  const clipHitFromEvent = (event: ThreeEvent<PointerEvent | MouseEvent>) => visibleSceneHit(event.intersections, (candidate) => {
    if (!candidate.uv || !currentCutPixels) return true;
    const pixel = slicePixel(candidate.uv, currentCutPixels.image.width, currentCutPixels.image.height);
    return currentCutPixels.image.pixels[(pixel.y * currentCutPixels.image.width + pixel.x) * 4 + 3] >= 128;
  });

  const resolveClipHit = async (hit: SceneHit | null, direction: Vector3, isCurrent: () => boolean): Promise<{
    regionId: number | null; kind: "annotation" | "major" | "surface"; hemisphere: Hemisphere;
  } | undefined> => {
    if (!hit) return { regionId: null, kind: "annotation", hemisphere: "both" };
    const hemisphere = source === "allen" ? atlasPointHemisphere(hit.point.z) : "both";
    if (hit.object.userData.sliceSection) {
      const mask = currentCutPixels?.mask;
      if (!hit.uv || !mask) return undefined;
      return { regionId: sliceRegionAt(hit.uv, mask, sliceMaskValueToRegionId), kind: "annotation", hemisphere };
    }
    const exactRegionId = hit.object.userData.tooltipRegionId ?? hit.object.userData.regionId;
    if (typeof exactRegionId === "number") return { regionId: exactRegionId, kind: REGION_BY_ID.has(exactRegionId) ? "major" : "annotation", hemisphere };
    const point = hit.point.clone();
    if (source === "subject") {
      const regionId = await requestSubjectRegion({ point: [point.x, -point.y, point.z], direction: [direction.x, -direction.y, direction.z] });
      return { regionId, kind: "surface", hemisphere };
    }
    const controller = new AbortController();
    for (const depth of [0.0125, 0.0375, 0.0625]) {
      if (!isCurrent()) return undefined;
      const location = atlasSurfaceLocation(point.clone().addScaledVector(direction, depth));
      if (!location) continue;
      const mask = await loadConnectivityPixels(detailedAnnotationMaskUrl("coronal", location.index, 25), controller.signal);
      const x = Math.min(mask.width - 1, Math.floor(location.horizontal * mask.width));
      const y = Math.min(mask.height - 1, Math.floor(location.vertical * mask.height));
      const offset = (y * mask.width + x) * 4;
      const value = mask.pixels[offset] | (mask.pixels[offset + 1] << 8) | (mask.pixels[offset + 2] << 16);
      const regionId = sliceMaskValueToRegionId?.get(value);
      if (regionId) return { regionId, kind: "surface", hemisphere };
    }
    return { regionId: null, kind: "surface", hemisphere };
  };

  const handlePointerMove = (event: ThreeEvent<PointerEvent>) => {
    if (experimentExplorerActive) return;
    if (event.buttons !== 0) {
      clearPointerHover();
      return;
    }
    event.stopPropagation();
    if (slice3DMode === "clip") {
      if (subjectHoverTimer.current !== null) window.clearTimeout(subjectHoverTimer.current);
      const sequence = ++subjectPickSequence.current;
      const hit = clipHitFromEvent(event), direction = event.ray.direction.clone();
      const isCurrent = () => sequence === subjectPickSequence.current;
      const inspect = () => void resolveClipHit(hit, direction, isCurrent).then((pick) => {
        if (!isCurrent()) return;
        if (pick?.kind === "surface") onInspectRegion(pick.regionId);
        else onInspectSliceRegion(pick?.regionId ?? null);
      }).catch(() => { if (isCurrent()) onInspectSliceRegion(null); });
      if (hit?.object.userData.wholeBrain || hit?.object.userData.subjectBrain) {
        onInspectSliceRegion(null);
        subjectHoverTimer.current = window.setTimeout(inspect, 70);
      } else inspect();
      return;
    }
    if (source === "subject" && subjectRegionsAvailable) {
      const pick = subjectPickFromEvent(event);
      if (!pick) return;
      if (subjectHoverTimer.current !== null) window.clearTimeout(subjectHoverTimer.current);
      const sequence = ++subjectPickSequence.current;
      subjectHoverTimer.current = window.setTimeout(() => {
        void requestSubjectRegion(pick).then((regionId) => {
          if (sequence !== subjectPickSequence.current) return;
          onInspectRegion(regionId);
          if (!pointerInteractionLocked) onHoverDetailedRegion(regionId);
        });
      }, 70);
      return;
    }
    const regionId = regionFromEvent(event);
    onInspectRegion(regionId);
    if (!pointerInteractionLocked) onHoverRegion(regionId, hemisphereFromEvent(event, regionId));
  };

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (experimentExplorerActive) return;
    if (pointerGesture.current.dragged || pointerGesture.current.button !== 0) return;
    if (slice3DMode === "clip") {
      if (subjectHoverTimer.current !== null) window.clearTimeout(subjectHoverTimer.current);
      subjectPickSequence.current += 1;
      const sequence = ++clickPickSequence.current;
      const isCurrent = () => sequence === clickPickSequence.current;
      const additive = event.shiftKey;
      void resolveClipHit(clipHitFromEvent(event), event.ray.direction.clone(), isCurrent).then((pick) => {
        if (!isCurrent() || !pick) return;
        if (pick.kind === "annotation") onSelectSliceRegion(pick.regionId, additive, pick.hemisphere);
        else if (pick.kind === "surface") onSelectDetailedRegion(pick.regionId, additive, pick.hemisphere);
        else onSelectRegion(pick.regionId, additive, pick.hemisphere);
      }).catch(() => {});
      return;
    }
    if (source === "subject" && subjectRegionsAvailable) {
      const pick = subjectPickFromEvent(event);
      if (!pick) return;
      const sequence = ++subjectPickSequence.current;
      void requestSubjectRegion(pick).then((regionId) => {
        if (sequence !== subjectPickSequence.current) return;
        if (regionId === null) onSelectRegion(null, event.shiftKey);
        else onSelectDetailedRegion(regionId, event.shiftKey);
      });
      return;
    }
    const regionId = regionFromEvent(event);
    onSelectRegion(regionId, event.shiftKey, hemisphereFromEvent(event, regionId));
  };

  const clearPointerHover = () => {
    if (subjectHoverTimer.current !== null) window.clearTimeout(subjectHoverTimer.current);
    subjectHoverTimer.current = null;
    subjectPickSequence.current += 1;
    onHoverExperiment(null);
    onInspectRegion(null);
    onHoverDetailedRegion(null);
    onHoverRegion(null);
  };

  return (
    <Canvas
      camera={{ position: [15, 13, 16], fov: 38, near: 0.1, far: 100 }}
      dpr={connectivityProjectionUrl ? 1 : [1, 1.5]}
      frameloop="demand"
      gl={{ antialias: true, stencil: true, outputColorSpace: SRGBColorSpace }}
      onCreated={({ gl, raycaster }) => {
        gl.localClippingEnabled = true;
        raycaster.layers.enable(1);
      }}
      onContextMenu={(event) => event.preventDefault()}
      onPointerLeave={clearPointerHover}
      onPointerDownCapture={(event) => {
        clickPickSequence.current += 1;
        pressedExperiment.current = null;
        if (!experimentExplorerActive) clearPointerHover();
        pointerGesture.current = {
          x: event.clientX,
          y: event.clientY,
          button: event.button,
          dragged: false,
        };
      }}
      onPointerMoveCapture={(event) => {
        const gesture = pointerGesture.current;
        if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 4) {
          gesture.dragged = true;
          if (event.buttons !== 0) onHoverExperiment(null);
        }
      }}
      onPointerUpCapture={(event) => {
        const gesture = pointerGesture.current;
        if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 4) {
          gesture.dragged = true;
        }
        const experiment = pressedExperiment.current;
        pressedExperiment.current = null;
        if (experimentExplorerActive && experiment && event.button === 0 &&
          gesture.button === 0 && !gesture.dragged) {
          onSelectExperiment(experiment);
        }
      }}
      onPointerCancelCapture={() => {
        pointerGesture.current.dragged = true;
        pressedExperiment.current = null;
      }}
      onPointerMissed={(event) => {
        if (pointerGesture.current.dragged || pointerGesture.current.button !== 0) return;
        if (experimentExplorerActive && !event.shiftKey) {
          onSelectExperiment(null);
          onHoverExperiment(null);
        }
        onSelectRegion(null, event.shiftKey);
      }}
      shadows
    >
      <color attach="background" args={["#111513"]} />
      <ResponsiveCameraView />
      <LayeredAtlasRendererView
        connectivityVisible={Boolean(connectivityProjectionUrl || connectivityInjectionUrl || connectivityInjectionCenter)}
        overlayVisible={
          experimentExplorerActive ||
          selectionLocked ||
          selectedRegionId !== null ||
          detailedRegion !== null ||
          persistentDetailedRegions.length > 0 ||
          slice3DMode === "clip"
        }
      />
      <ambientLight intensity={0.18} />
      <hemisphereLight args={["#d8f0e2", "#18201c", 0.55]} />
      <directionalLight
        castShadow
        intensity={2.5}
        position={[8, 12, 10]}
        shadow-mapSize={[1024, 1024]}
      />
      <directionalLight color="#7ea6d8" intensity={0.9} position={[-8, -3, -6]} />
      <Suspense fallback={null}>
        <group scale={source === "allen" ? ALLEN_SCENE_SCALE : SUBJECT_SCENE_SCALE} onClick={handleClick} onPointerMove={handlePointerMove} onPointerOut={(event) => {
          if (slice3DMode !== "clip" || event.intersections.length === 0) clearPointerHover();
        }}>
          {source === "allen" && <AnatomicalMarkers />}
          {experimentExplorerActive && (
            <ExperimentMarkers
              experiments={experiments}
              hoveredId={hoveredExperimentId}
              selectedId={selectedExperimentId}
              onHover={onHoverExperiment}
              onPress={(experiment) => { pressedExperiment.current = experiment; }}
            />
          )}
          {connectivityProjectionUrl && connectivityVolumeShape && (
            <ConnectivityVolume
              center={connectivityVolumeCenter}
              clipEnabled={slice3DMode === "clip"}
              clippingPlane={clippingPlane}
              highColor="#fffde8"
              lowColor="#159447"
              opacity={connectivityOpacity}
              spacingMm={connectivityVolumeSpacingMm}
              shape={connectivityVolumeShape}
              threshold={connectivityThreshold}
              url={connectivityProjectionUrl}
            />
          )}
          {connectivityInjectionUrl && connectivityVolumeShape && (
            <ConnectivityVolume
              center={connectivityVolumeCenter}
              clipEnabled={slice3DMode === "clip"}
              clippingPlane={clippingPlane}
              highColor="#fff0d8"
              lowColor="#ff3f2e"
              opacity={connectivityOpacity}
              renderOrder={11}
              spacingMm={connectivityVolumeSpacingMm}
              shape={connectivityVolumeShape}
              threshold={connectivityThreshold}
              url={connectivityInjectionUrl}
            />
          )}
          {!connectivityInjectionUrl && connectivityInjectionCenter && (
            <mesh position={connectivityInjectionCenter} renderOrder={11} onUpdate={(mesh) => mesh.layers.set(2)}>
              <sphereGeometry args={[connectivityInjectionRadius, 24, 16]} />
              <meshStandardMaterial
                {...connectivityCutMask(slice3DMode === "clip")}
                color="#ff4b35"
                emissive="#ff2f24"
                emissiveIntensity={0.65}
                clippingPlanes={slice3DMode === "clip" ? [clippingPlane] : []}
                opacity={connectivityOpacity}
                transparent={connectivityOpacity < 1}
                depthTest={false}
                depthWrite={false}
              />
            </mesh>
          )}
          <AtlasSlicePlaneView
            importedManifest={source === "subject" ? importedManifest : null}
            index={sliceIndex}
            plane={activePlane}
            resolution={sliceResolution}
            visible={slice3DMode === "plane"}
          />
          <Suspense fallback={null}>
            {slice3DMode === "clip" && (
              <AtlasSliceSectionView
                clippingPlane={clippingPlane}
                annotationOutlineSrc={sliceAnnotationOutlineSrc}
                regionColorsVisible={sliceRegionColorsVisible}
                connectivityProjectionSrc={connectivitySliceProjectionSrc}
                connectivityInjectionSrc={connectivitySliceInjectionSrc}
                connectivityOpacity={connectivityOpacity}
                connectivityThreshold={connectivityThreshold}
                imageUrl={
                  source === "subject"
                    ? subjectSlice3DUrl(activePlane, sliceIndex, subjectRevision)
                    : undefined
                }
                index={sliceIndex}
                importedManifest={source === "subject" ? importedManifest : null}
                plane={activePlane}
                resolution={sliceResolution}
              />
            )}
          </Suspense>
          <group
            scale={0.001}
          >
            {source === "subject" ? (
              <SubjectBrainMesh
                baseOpacity={baseOpacity}
                clipEnabled={slice3DMode === "clip"}
                clippingPlane={clippingPlane}
                dimmed={!contextActive && sceneRegionId !== null}
                revision={subjectRevision}
                visible={wholeBrainVisible}
              />
            ) : (
              <WholeBrainMesh
                baseOpacity={baseOpacity}
                clipEnabled={slice3DMode === "clip"}
                clippingPlane={clippingPlane}
                depthContextEnabled={depthContextActive}
                dimmed={!contextActive && sceneRegionId !== null}
                visible={wholeBrainVisible}
              />
            )}
            {source === "allen" && REGIONS.map((region) => (
              <Suspense fallback={null} key={region.id}>
                <AtlasRegionMesh
                  baseOpacity={baseOpacity}
                  clipEnabled={slice3DMode === "clip"}
                  clippingPlane={clippingPlane}
                  depthContextEnabled={depthContextActive}
                  dimmed={
                    !contextActive &&
                    sceneRegionId !== null &&
                    sceneRegionId !== region.id
                  }
                  highlighted={sceneRegionId === region.id || highlightedMajorIds.has(region.id)}
                  hemisphere={hemisphereForRegion(region.id, sceneRegionId === region.id)}
                  isolated={isolatedRegionId === region.id}
                  region={region}
                  visible={
                    visibility[region.id] &&
                    (!depthContextActive ||
                      !wholeBrainVisible ||
                      sceneRegionId === region.id || highlightedMajorIds.has(region.id))
                  }
                />
              </Suspense>
            ))}
            {source === "allen" && detailedRegion && !detailedRegionIsMajor && (
              <Suspense fallback={null} key={detailedRegion.id}>
                <DetailedAtlasRegionMesh structure={detailedRegion} hemisphere={hemisphereForRegion(detailedRegion.id, true)} inspectable={slice3DMode === "clip"} />
              </Suspense>
            )}
            {source === "allen" && selectedDetailedRegions.filter((structure) => structure.id !== detailedRegion?.id && !REGION_BY_ID.has(structure.id))
              .map((structure) => <Suspense fallback={null} key={`selected-${structure.id}`}>
                <DetailedAtlasRegionMesh structure={structure} hemisphere={selectionHemisphere(regionSelections, structure.id)} inspectable={slice3DMode === "clip"} />
              </Suspense>)}
            {source === "allen" && persistentDetailedRegions
              .filter((structure) => structure.id !== detailedRegion?.id && !selectedDetailedRegions.some((entry) => entry.id === structure.id))
              .map((structure) => (
                <Suspense fallback={null} key={`persistent-${structure.id}`}>
                  <DetailedAtlasRegionMesh highlighted={false} structure={structure} hemisphere={selectionHemisphere(isolatedRegionSelections, structure.id)} inspectable={slice3DMode === "clip"} />
                </Suspense>
              ))}
            {source === "subject" && subjectRegionsAvailable && REGIONS.map((region) => {
              const highlighted = sceneRegionId === region.id || highlightedMajorIds.has(region.id);
              return highlighted && visibility[region.id] ? (
                <Suspense fallback={null} key={region.id}>
                  <SubjectRegionMesh
                    overlay={selectedMajorRegionIds.includes(region.id) || highlightedMajorIds.has(region.id) || selectedRegionId === region.id}
                    region={region}
                    revision={annotationRevision}
                    visible
                  />
                </Suspense>
              ) : null;
            })}
            {source === "subject" && subjectRegionsAvailable && detailedRegion && !detailedRegionIsMajor && (
              <Suspense fallback={null} key={detailedRegion.id}>
                <SubjectDetailedRegionMesh
                  inspectable={slice3DMode === "clip"}
                  revision={annotationRevision}
                  structure={detailedRegion}
                />
              </Suspense>
            )}
            {source === "subject" && subjectRegionsAvailable && selectedDetailedRegions.filter((structure) => structure.id !== detailedRegion?.id && !REGION_BY_ID.has(structure.id))
              .map((structure) => <Suspense fallback={null} key={`selected-${structure.id}`}>
                <SubjectDetailedRegionMesh revision={annotationRevision} structure={structure} inspectable={slice3DMode === "clip"} />
              </Suspense>)}
            {source === "subject" && subjectRegionsAvailable && persistentDetailedRegions
              .filter((structure) => structure.id !== detailedRegion?.id && !selectedDetailedRegions.some((entry) => entry.id === structure.id))
              .map((structure) => (
                <Suspense fallback={null} key={`persistent-${structure.id}`}>
                  <SubjectDetailedRegionMesh
                    inspectable={slice3DMode === "clip"}
                    highlighted={false}
                    revision={annotationRevision}
                    structure={structure}
                  />
                </Suspense>
              ))}
          </group>
        </group>
        <Environment preset="studio" environmentIntensity={0.35} />
      </Suspense>
      <IndependentOrbitControls source={source} views={cameraViews} resetRevision={cameraResetRevision} />
    </Canvas>
  );
}

export default memo(AtlasScene);

export function clearRegionMeshCache(urls: string[]) {
  for (const url of urls) useGLTF.clear(url);
}

useGLTF.preload("/atlas/regions/997.glb");
