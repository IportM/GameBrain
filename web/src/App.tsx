import { useI18n } from "./i18n";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type WheelEvent,
  useSyncExternalStore,
} from "react";

import InteractiveSlice, { type ConnectivityInspection } from "./InteractiveSlice";
import AddNativeDataDialog from "./AddNativeDataDialog";
import MyDataDialog from "./MyDataDialog";
import GuidedHelp from "./GuidedHelp";
import NativeSpaceSwitcher from "./NativeSpaceSwitcher";
import PerformanceDialog from "./PerformanceDialog";
import { viewerPerformance } from "./viewerPerformance";
import { useSpaceSetting } from "./useSpaceSetting";
import { clearSpaceSettings, defaultSpaceSource, flushSpaceSettings, hasSpaceSettings, initialNativeSpaces, readSpaceSetting, reloadNativeSpace, type NativeSpaceLibrary } from "./nativeSpaceContext";
import { ViewerDisplayControls, ViewerSidebarHeader } from "./ViewerControls";
import { importTypeForManifest, suggestedImageType, type ImageImportType } from "./imageImportType";
import DissectionImportPanel from "./DissectionImportPanel";
import { nativeSliceCounts, resolveNativeSlicePositions, type NativeSlicePositions } from "./nativeSlicePositions";
import SliceComparison from "./SliceComparison";
import ModalityAlignment from "./ModalityAlignment";
import RegionTooltip from "./RegionTooltip";
import ExperimentExplorerPanel from "./ExperimentExplorerPanel";
import { hasPrimaryInjectionInRegion } from "./experimentFilter";
import ConnectivityLibrary from "./ConnectivityLibrary";
import type { DownloadedConnectivityExperiment } from "./data";
import { ConnectivityReadout, SliceToolbar } from "./SliceToolbar";
import type { ViewerSource } from "./AtlasScene";
import {
  INITIAL_ALLEN_REGISTRATION_STATE,
  INITIAL_CONNECTIVITY_STATE,
  INITIAL_MODALITY_STATE,
  INITIAL_REGISTRATION_STATE,
  readAllenRegistrationResponse,
  readConnectivityResponse,
  readImportResponse,
  readModalityResponse,
  type AllenRegistrationState,
  type ConnectivitySearchResponse,
  type ConnectivitySearchResult,
  type ConnectivityState,
  type ModalityState,
  type RegistrationState,
} from "./data";
import {
  ATLAS_VOLUME_CENTER_MM,
  MASK_VALUE_BY_REGION_ID,
  REGION_BY_ID,
  REGIONS,
  SLICE_PLANES,
  retainedSideLabel,
  SLICE_PLANE_ORDER,
  nearestAllenSliceIndex,
  resolutionMm,
  sliceCount,
  sliceMaskUrl,
  sliceUrl,
  type ClipDirection,
  type Slice3DMode,
  type SlicePlane,
  type SliceResolution,
} from "./atlas";
import {
  connectivityOverlayUrl,
  connectivityVolumeUrl,
  nativeConnectivityOverlayUrl,
  nativeConnectivityVolumeUrl,
  modalitySliceUrl,
  subjectAllenMaskUrl,
  subjectAllenDetailedMaskUrl,
  subjectAllenDetailedOutlineUrl,
  subjectAllenDetailedRegionUrl,
  subjectMaskOutlineUrl,
  subjectSlice3DUrl,
  subjectSliceUrl,
} from "./viewerUrls";
import { preloadImages } from "./imagePreload";
import {
  loadModalitySlice,
  type ModalityPalette,
  type ModalitySlice,
} from "./modalityVolume";
import RegionSidebar from "./RegionSidebar";
import type { CameraViewStore } from "./ViewerOrbitControls";
import type { DissectionSeries } from "./dissectionData";
import Workspace from "./Workspace";
import { ImageWorkflow, WorkflowStatus, type ImageTask } from "./ImageWorkflow";
import { useDialogFocus } from "./useDialogFocus";
import { regionHoverDelay } from "./regionMeshPerformance";
import { regionSelectionKey, shouldReleaseRegionSelection, updateRegionSelection, type Hemisphere, type SelectedRegion } from "./regionSelection";
import { uploadFile } from "./uploadFile";
import type { TaskProgress } from "./taskProgress";
import { Activity, ArrowLeft, RotateCcw, Square, X } from "lucide-react";
import {
  detailedAnnotationMaskUrl,
  detailedAnnotationOutlineUrl,
  majorRegionIdFor,
  type DetailedAnnotationManifest,
  type DetailedAnnotationStructure,
} from "./detailedAnnotations";

const AtlasScene = lazy(() => import("./AtlasScene"));
const NativeViewer = lazy(() => import("./NativeViewer"));
const DissectionViewer = lazy(() => import("./DissectionViewer"));
const MAJOR_REGION_IDS = new Set(REGIONS.map((region) => region.id));
const SUBJECT_VOLUME_CENTER_MM: [number, number, number] = [0, 0, 0];
const DEFAULT_SUBJECT_VOLUME_SPACING_MM: [number, number, number] = [0.1, 0.1, 0.1];

type RegionStatistics = {
  region_id: number;
  region_name: string;
  region_acronym: string;
  descendant_count: number;
  region_voxels: number;
  valid_voxels: number;
  excluded_voxels: number;
  voxel_volume_mm3: number | null;
  sampled_volume_mm3: number | null;
  zero_policy: "included" | "excluded";
  statistics: null | {
    mean: number;
    std: number;
    median: number;
    min: number;
    max: number;
    p05: number;
    p95: number;
  };
};

function formatMeasurement(value: number) {
  return value.toLocaleString("en-GB", { maximumSignificantDigits: 6 });
}

export default function App() {
  const { t } = useI18n();
  const formatValue = formatMeasurement;
  const [tooltipRegionId, setTooltipRegionId] = useState<number | null>(null);
  const [hoveredRegionId, setHoveredRegionId] = useState<number | null>(null);
  const [menuHoveredRegionId, setMenuHoveredRegionId] = useState<number | null>(null);
  const [lastInspectedRegionId, setLastInspectedRegionId] = useState<number | null>(null);
  const [spaceHydrating, setSpaceHydrating] = useState(hasSpaceSettings);
  const [spaceRegistrationLoaded, setSpaceRegistrationLoaded] = useState(false);
  const [spaceModalitiesLoaded, setSpaceModalitiesLoaded] = useState(false);
  const restoredSpaceOnBoot = useRef(hasSpaceSettings());
  const [spaceLibrary, setSpaceLibrary] = useState<NativeSpaceLibrary | null>(initialNativeSpaces);
  const [spaceError, setSpaceError] = useState("");
  const [spaceSwitching, setSpaceSwitching] = useState(false);
  const [selectedRegions, setSelectedRegions] = useSpaceSetting<SelectedRegion[]>("selectedRegions", []);
  const [bilateralSelection, setBilateralSelection] = useSpaceSetting("bilateralSelection", false);
  const [hoveredHemisphere, setHoveredHemisphere] = useState<Hemisphere>("right");
  const primarySelection = selectedRegions.at(-1);
  const selectedRegionId = primarySelection && !primarySelection.detailed ? primarySelection.id : null;
  const selectedDetailedRegionId = primarySelection?.detailed ? primarySelection.id : null;
  const [isolatedRegionId, setIsolatedRegionId] = useState<number | null>(null);
  const [activePlane, setActivePlane] = useSpaceSetting<SlicePlane>("activePlane", "coronal");
  const [personalDissectionSeries, setDissectionSeries] = useState<DissectionSeries | null>(null);
  const [referenceDissections, setReferenceDissections] = useState<DissectionSeries[]>([]);
  const [dissectionSpecimenId, setDissectionSpecimenId] = useState<string | null>(null);
  const dissectionEpochs = useRef<Record<string, string>>({});
  const dissectionSpecimens = useMemo(() => [...(personalDissectionSeries ? [{ ...personalDissectionSeries, name: "My dissection" }] : []), ...referenceDissections], [personalDissectionSeries, referenceDissections]);
  const dissectionSeries = dissectionSpecimens.find((series) => series.id === dissectionSpecimenId) ?? dissectionSpecimens[0] ?? null;
  const [dissectionClosureColor, setDissectionClosureColor] = useState("#929e9e");
  const [dissectionActive, setDissectionActive] = useState(false);
  const [dissectionInitialStage, setDissectionInitialStage] = useState<string | undefined>();
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/dissection/stages", { signal: controller.signal }).then((response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted) setDissectionSeries(data?.series ?? null); }).catch(() => undefined);
    void fetch("/api/dissection/specimens", { signal: controller.signal }).then((response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted) setReferenceDissections(Array.isArray(data?.specimens) ? data.specimens : []); }).catch(() => undefined);
    return () => controller.abort();
  }, []);
  const [sliceResolution, setSliceResolution] = useSpaceSetting<SliceResolution>("sliceResolution", 25);
  const [nativeSlicePositions, setNativeSlicePositions] = useSpaceSetting<NativeSlicePositions | null>("nativeSlicePositions", null);
  const [sliceIndexesBySource, setSliceIndexesBySource] = useSpaceSetting<
    Record<ViewerSource, Record<SlicePlane, number>>
  >("sliceIndexesBySource", () => {
    const centeredAllenIndexes = Object.fromEntries(
      SLICE_PLANE_ORDER.map((plane) => [plane, Math.floor(sliceCount(plane, 25) / 2)]),
    ) as Record<SlicePlane, number>;
    return {
      allen: centeredAllenIndexes,
      subject: { ...centeredAllenIndexes },
    };
  });
  const [slice3DMode, setSlice3DMode] = useSpaceSetting<Slice3DMode>("slice3DMode", "none");
  const [clipDirection, setClipDirection] = useSpaceSetting<ClipDirection>("clipDirection", "positive");
  const [brainOpacity, setBrainOpacity] = useSpaceSetting("brainOpacity", 0.35);
  const [wholeBrainVisible, setWholeBrainVisible] = useSpaceSetting("wholeBrainVisible", true);
  const [regionSearch, setRegionSearch] = useState("");
  const [sidebarCollapsed, setSidebarCollapsed] = useSpaceSetting("sidebarCollapsed", false);
  const [sceneResetKey, setSceneResetKey] = useState(0);
  const [cameraResetRevision, setCameraResetRevision] = useState(0);
  const cameraViews = useRef<CameraViewStore>(readSpaceSetting("cameraViews", {}));
  const [sceneReady, setSceneReady] = useState(false);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [myDataOpen, setMyDataOpen] = useState(false);
  const [performanceOpen, setPerformanceOpen] = useState(false);
  const performanceState = useSyncExternalStore(viewerPerformance.subscribe, viewerPerformance.getSnapshot, viewerPerformance.getSnapshot);
  const [allenRegistrationOpen, setAllenRegistrationOpen] = useState(false);
  const [connectivityOpen, setConnectivityOpen] = useState(false);
  const [downloadedConnectivity, setDownloadedConnectivity] = useState<DownloadedConnectivityExperiment[]>([]);
  const [connectivityLibraryError, setConnectivityLibraryError] = useState<string | null>(null);
  const [experimentExplorerEnabled, setExperimentExplorerEnabled] = useState(false);
  const [experimentCatalogue, setExperimentCatalogue] = useState<ConnectivitySearchResult[]>([]);
  const [experimentCatalogueLoading, setExperimentCatalogueLoading] = useState(false);
  const [experimentCatalogueError, setExperimentCatalogueError] = useState<string | null>(null);
  const [experimentCatalogueRetry, setExperimentCatalogueRetry] = useState(0);
  const lastExperimentCatalogueLoad = useRef({ time: 0, retry: -1 });
  const [experimentFilterRegion, setExperimentFilterRegion] = useState(false);
  const [hoveredExperiment, setHoveredExperiment] = useState<ConnectivitySearchResult | null>(null);
  const [selectedExperiment, setSelectedExperiment] = useState<ConnectivitySearchResult | null>(null);
  const [modalitiesOpen, setModalitiesOpen] = useState(false);
  const [connectivityExperimentId, setConnectivityExperimentId] = useState("100140756");
  const [connectivityLoadMode, setConnectivityLoadMode] = useState<"region" | "id">("region");
  const [connectivityRegionQuery, setConnectivityRegionQuery] = useState("Isocortex");
  const [connectivitySearchStatus, setConnectivitySearchStatus] =
    useState<"idle" | "loading" | "completed" | "failed">("idle");
  const [connectivitySearchMessage, setConnectivitySearchMessage] = useState(
    "Recherchez une région d'injection Allen",
  );
  const [connectivitySearchResults, setConnectivitySearchResults] =
    useState<ConnectivitySearchResult[]>([]);
  const [connectivityVisible, setConnectivityVisible] = useSpaceSetting("connectivityVisible", false);
  const [projectionVisible, setProjectionVisible] = useSpaceSetting("projectionVisible", true);
  const [injectionVisible, setInjectionVisible] = useSpaceSetting("injectionVisible", true);
  const [connectivityOpacity, setConnectivityOpacity] = useSpaceSetting("connectivityOpacity", 0.85);
  const [connectivityThreshold, setConnectivityThreshold] = useSpaceSetting("connectivityThreshold", 0.05);
  const [connectivityHoverInspection, setConnectivityHoverInspection] =
    useState<ConnectivityInspection | null>(null);
  const [connectivityPinnedInspection, setConnectivityPinnedInspection] =
    useState<ConnectivityInspection | null>(null);
  const [registrationPending, setRegistrationPending] = useState(false);
  const [registrationFile, setRegistrationFile] = useState<File | null>(null);
  const [importMode, setImportMode] = useState<ImageImportType>("");
  const [dataImportKind, setDataImportKind] = useState<"image" | "dissection">("image");
  const [nativeRgbRevision, setNativeRgbRevision] = useState(0);
  const [nativeHemispheresReady, setNativeHemispheresReady] = useState(false);
  const [nativeTractRevision, setNativeTractRevision] = useState(0);
  const [nativeDataKind, setNativeDataKind] = useState<"rgb" | "tractogram" | "fa">("rgb");
  const [nativeDataError, setNativeDataError] = useState("");
  const [addDataOpen, setAddDataOpen] = useState(false);
  const [nativeDataFile, setNativeDataFile] = useState<File | null>(null);
  const [modalityFile, setModalityFile] = useState<File | null>(null);
  const [modalityName, setModalityName] = useState("");
  const [modalityCreatesMask, setModalityCreatesMask] = useState(false);
  const [modalityState, setModalityState] = useState<ModalityState>(INITIAL_MODALITY_STATE);
  const [imageUploadProgress, setImageUploadProgress] = useState<TaskProgress | null>(null);
  const [stoppingTasks, setStoppingTasks] = useState(false);
  const [serverTasksRunning, setServerTasksRunning] = useState(false);
  const [dissectionImportBusy, setDissectionImportBusy] = useState(false);
  const [stopTasksError, setStopTasksError] = useState<string | null>(null);
  const uploadControllers = useRef(new Set<AbortController>());
  const taskGeneration = useRef(0);
  const uploadTaskFile = async (url: string, file: File, headers: Record<string, string>, onProgress: (progress: TaskProgress | null) => void) => {
    const controller = new AbortController();
    uploadControllers.current.add(controller);
    try { return await uploadFile(url, file, headers, onProgress, controller.signal); }
    finally { uploadControllers.current.delete(controller); }
  };
  const [modalityUploadProgress, setModalityUploadProgress] = useState<TaskProgress | null>(null);
  const [activeModalityId, setActiveModalityId] = useSpaceSetting<string | null>("activeModalityId", null);
  const modalityWindowInitialized = useRef(activeModalityId);
  const [registrationQC, setRegistrationQC] = useState(false);
  const [loadedModalitySlice, setLoadedModalitySlice] = useState<{
    key: string;
    data: ModalitySlice;
  } | null>(null);
  const [modalityMin, setModalityMin] = useSpaceSetting("modalityMin", 0);
  const [modalityMax, setModalityMax] = useSpaceSetting("modalityMax", 1);
  const [modalityPalette, setModalityPalette] = useSpaceSetting<ModalityPalette>("modalityPalette", "gray");
  const [modalityInverted, setModalityInverted] = useSpaceSetting("modalityInverted", false);
  const [regionStatisticsPending, setRegionStatisticsPending] = useState(false);
  const [includeZeroVoxels, setIncludeZeroVoxels] = useState(false);
  const measurementQuery = includeZeroVoxels ? "?includeZeros=1" : "";
  const [regionStatistics, setRegionStatistics] = useState<RegionStatistics | null>(null);
  const [regionStatisticsError, setRegionStatisticsError] = useState<string | null>(null);
  const [regionExportOpen, setRegionExportOpen] = useState(false);
  const [regionExportSearch, setRegionExportSearch] = useState("");
  const [regionExportIds, setRegionExportIds] = useState<Set<number>>(() => new Set());
  const [regionExportPending, setRegionExportPending] = useState(false);
  const [regionExportError, setRegionExportError] = useState<string | null>(null);
  const [registrationState, setRegistrationState] = useState<RegistrationState>(
    INITIAL_REGISTRATION_STATE,
  );
  const [allenRegistrationState, setAllenRegistrationState] =
    useState<AllenRegistrationState>(INITIAL_ALLEN_REGISTRATION_STATE);
  const [connectivityState, setConnectivityState] =
    useState<ConnectivityState>(INITIAL_CONNECTIVITY_STATE);
  const [viewerSource, setViewerSource] = useSpaceSetting<ViewerSource>("viewerSource", defaultSpaceSource);
  const experimentExplorerActive = experimentExplorerEnabled && viewerSource === "allen";

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/connectivity/library", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json() as { results?: DownloadedConnectivityExperiment[] };
        if (!response.ok || !Array.isArray(payload.results)) throw new Error("Liste des expériences indisponible");
        if (!controller.signal.aborted) {
          setDownloadedConnectivity(payload.results);
          setConnectivityLibraryError(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setConnectivityLibraryError("Liste des expériences indisponible");
      });
    return () => controller.abort();
  }, [connectivityState.finishedAt, connectivityState.nativeStatus, registrationState.finishedAt, connectivityOpen]);
  const [showAllenRegionColors, setShowAllenRegionColors] = useSpaceSetting("showAllenRegionColors", true);
  const [showBrainOnly, setShowBrainOnly] = useSpaceSetting("showBrainOnly", false);
  const [showImportedMask, setShowImportedMask] = useSpaceSetting("showImportedMask", true);
  const [showImportedAnnotations, setShowImportedAnnotations] = useSpaceSetting("showImportedAnnotations", true);
  const [detailedAnnotations, setDetailedAnnotations] =
    useState<DetailedAnnotationManifest | null>(null);
  const [hoveredDetailedRegionId, setHoveredDetailedRegionId] = useState<number | null>(null);
  const [displayedDetailedRegionIds, setDisplayedDetailedRegionIds] = useSpaceSetting<Set<number>>(
    "displayedDetailedRegionIds", () => new Set(),
  );
  const [regionVisibilityMode, setRegionVisibilityMode] = useSpaceSetting("regionVisibilityMode", false);
  const [nativeSceneDetailedRegionId, setNativeSceneDetailedRegionId] = useState<number | null>(null);
  const activatedSubjectRevision = useRef<string | null>(null);
  const showCompletedImport = useRef(false);
  const sessionMenuRef = useRef<HTMLDetailsElement>(null);
  const regionExportListRef = useRef<HTMLDivElement>(null);
  const sliceWheelDelta = useRef(0);
  const pendingWheelSteps = useRef(0);
  const sliceWheelFrame = useRef<number | null>(null);
  const pendingSliderIndex = useRef<number | null>(null);
  const sliceSliderFrame = useRef<number | null>(null);
  const previousSlicePosition = useRef<{
    index: number;
    plane: SlicePlane;
    resolution: SliceResolution;
    source: ViewerSource;
  } | null>(null);
  const [visibility, setVisibility] = useSpaceSetting<Record<number, boolean>>("visibility", () =>
    Object.fromEntries(REGIONS.map((region) => [region.id, true])),
  );
  const [isolationSnapshot, setIsolationSnapshot] = useSpaceSetting<{
    isolatedRegions: SelectedRegion[];
    displayedDetailedRegionIds: Set<number>;
    regionVisibilityMode: boolean;
    visibility: Record<number, boolean>;
    wholeBrainVisible: boolean;
  } | null>("isolationSnapshot", null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSceneReady(true), 80);
    return () => window.clearTimeout(timer);
  }, []);

  const hasRegionSelection = selectedRegionId !== null || selectedDetailedRegionId !== null;
  const sceneHoveredRegionId = menuHoveredRegionId ?? hoveredRegionId;
  const activeRegionId = sceneHoveredRegionId ?? selectedRegionId;
  const activeRegion = activeRegionId === null ? null : REGION_BY_ID.get(activeRegionId) ?? null;
  const detailedStructureById = useMemo(
    () => new Map(detailedAnnotations?.structures.map((structure) => [structure.id, structure]) ?? []),
    [detailedAnnotations],
  );
  const selectedIds = useMemo(() => new Set(selectedRegions.map((entry) => entry.id)), [selectedRegions]);
  const selectedSideLabels = useMemo(() => {
    const labels = new Map<number, string>();
    for (const entry of selectedRegions) {
      const side = entry.hemisphere === "left" ? "L" : entry.hemisphere === "right" ? "R" : "Both";
      labels.set(entry.id, labels.has(entry.id) ? `${labels.get(entry.id)} / ${side}` : side);
    }
    return labels;
  }, [selectedRegions]);
  const selectedMajorRegionIds = useMemo(() => selectedRegions.filter((entry) => !entry.detailed).map((entry) => entry.id), [selectedRegions]);
  const selectedDetailedStructures = useMemo(() => selectedRegions.filter((entry) => entry.detailed)
    .filter((entry, index, entries) => entries.findIndex((other) => other.id === entry.id) === index)
    .map((entry) => detailedStructureById.get(entry.id))
    .filter((entry): entry is DetailedAnnotationStructure => Boolean(entry)), [selectedRegions, detailedStructureById]);
  const selectedSliceHighlights = useMemo(() => selectedRegions.flatMap((entry) => {
    const region = entry.detailed ? detailedStructureById.get(entry.id) : REGION_BY_ID.get(entry.id);
    return region ? [{ maskValue: entry.detailed ? (region as DetailedAnnotationStructure).maskValue : MASK_VALUE_BY_REGION_ID[entry.id],
      color: region.color, detailed: entry.detailed, hemisphere: entry.hemisphere }] : [];
  }), [selectedRegions, detailedStructureById]);
  const inspectSceneRegion = useCallback((regionId: number | null) => {
    const structure = regionId === null ? null : detailedStructureById.get(regionId);
    setTooltipRegionId(structure ? majorRegionIdFor(structure) ?? regionId : regionId);
  }, [detailedStructureById]);
  const tooltipRegion = tooltipRegionId === null
    ? null
    : detailedStructureById.get(tooltipRegionId) ?? REGION_BY_ID.get(tooltipRegionId);
  const detailedMaskValueToRegionId = useMemo(
    () => new Map(
      detailedAnnotations?.structures.map((structure) => [structure.maskValue, structure.id]) ?? [],
    ),
    [detailedAnnotations],
  );
  const activeDetailedRegionId = hoveredDetailedRegionId ?? (sceneHoveredRegionId === null ? selectedDetailedRegionId : null);
  const hoveredDetailedRegion = hoveredDetailedRegionId === null ? null : detailedStructureById.get(hoveredDetailedRegionId) ?? null;
  const activeDetailedRegion = activeDetailedRegionId === null
    ? null
    : detailedStructureById.get(activeDetailedRegionId) ?? null;
  const nativeSceneDetailedRegion = nativeSceneDetailedRegionId === null
    ? null
    : detailedStructureById.get(nativeSceneDetailedRegionId) ?? null;
  const detailRegion = (selectedDetailedRegionId === null ? null : detailedStructureById.get(selectedDetailedRegionId))
    ?? (selectedRegionId === null ? null : REGION_BY_ID.get(selectedRegionId))
    ?? activeDetailedRegion ?? activeRegion ?? (
    lastInspectedRegionId === null ? null : detailedStructureById.get(lastInspectedRegionId) ?? REGION_BY_ID.get(lastInspectedRegionId) ?? null
  );
  const selectedRegion =
    selectedRegionId === null ? null : REGION_BY_ID.get(selectedRegionId) ?? null;
  const selectedDetailedRegion = selectedDetailedRegionId === null
    ? null
    : detailedStructureById.get(selectedDetailedRegionId) ?? null;
  const experimentFilterId = selectedDetailedRegionId ?? selectedRegionId;
  const coloredExperimentCatalogue = useMemo(() => experimentCatalogue.map((experiment) => {
    const id = experiment.primaryStructure.id;
    const structure = id === null ? undefined : detailedStructureById.get(id);
    return {
      ...experiment,
      primaryStructure: {
        ...experiment.primaryStructure,
        color: structure?.color ?? experiment.primaryStructure.color,
      },
    };
  }), [experimentCatalogue, detailedStructureById]);
  const visibleExperiments = useMemo(() => {
    if (!experimentFilterRegion) return coloredExperimentCatalogue;
    if (experimentFilterId === null) return [];
    return coloredExperimentCatalogue.filter((experiment) =>
      hasPrimaryInjectionInRegion(experiment, experimentFilterId, detailedStructureById));
  }, [coloredExperimentCatalogue, experimentFilterRegion, experimentFilterId, detailedStructureById]);

  useEffect(() => {
    setExperimentFilterRegion(experimentFilterId !== null);
    if (experimentExplorerActive && experimentFilterId === null) {
      setSelectedExperiment(null);
      setHoveredExperiment(null);
      setConnectivityVisible(false);
    }
  }, [experimentFilterId, experimentExplorerActive]);

  useEffect(() => {
    setHoveredExperiment(null);
    setSelectedExperiment((current) => current && visibleExperiments.some((item) => item.id === current.id)
      ? current : null);
  }, [visibleExperiments, experimentExplorerActive]);

  useEffect(() => {
    if (experimentExplorerActive && connectivityVisible) {
      setExperimentExplorerEnabled(false);
      setHoveredExperiment(null);
    }
  }, [experimentExplorerActive, connectivityVisible]);

  useEffect(() => {
    if (!experimentExplorerActive) return;
    if (experimentCatalogue.length > 0
      && lastExperimentCatalogueLoad.current.retry === experimentCatalogueRetry
      && Date.now() - lastExperimentCatalogueLoad.current.time < 10 * 60 * 1000) {
      setExperimentCatalogueLoading(false);
      return;
    }
    const controller = new AbortController();
    setExperimentCatalogueLoading(true);
    setExperimentCatalogueError(null);
    void fetch("/api/connectivity/experiments", { signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json() as { results?: ConnectivitySearchResult[]; message?: string };
        if (!response.ok || !Array.isArray(payload.results)) {
          throw new Error(payload.message ?? "Catalogue Allen indisponible");
        }
        if (!controller.signal.aborted) {
          lastExperimentCatalogueLoad.current = { time: Date.now(), retry: experimentCatalogueRetry };
          setExperimentCatalogue(payload.results);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setExperimentCatalogueError(error instanceof Error ? error.message : "Catalogue Allen indisponible");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setExperimentCatalogueLoading(false);
      });
    return () => controller.abort();
  }, [experimentExplorerActive, experimentCatalogueRetry]);
  const displayedDetailedRegions = useMemo(
    () => [...displayedDetailedRegionIds]
      .filter((regionId) => !MAJOR_REGION_IDS.has(regionId))
      .map((regionId) => detailedStructureById.get(regionId))
      .filter((structure): structure is DetailedAnnotationStructure => Boolean(structure)),
    [detailedStructureById, displayedDetailedRegionIds],
  );
  const activeSlice = SLICE_PLANES[activePlane];
  const activeModality = activeModalityId === null
    ? null
    : modalityState.modalities.find((modality) => modality.id === activeModalityId) ?? null;
  const activeModalitySliceKey = viewerSource === "subject" && activeModality
    ? `${activeModality.id}:${activePlane}:${sliceIndexesBySource.subject[activePlane]}:${registrationState.finishedAt ?? ""}`
    : null;
  const activeModalitySlice = activeModalitySliceKey !== null
    && loadedModalitySlice?.key === activeModalitySliceKey
    ? loadedModalitySlice.data
    : null;
  const measuredRegionId = viewerSource === "subject" && primarySelection?.hemisphere && primarySelection.hemisphere !== "both"
    ? null : selectedDetailedRegionId ?? selectedRegionId;
  const modalityWindow = useMemo<[number, number]>(
    () => [modalityMin, modalityMax],
    [modalityMax, modalityMin],
  );
  const importedManifest = registrationState.viewerManifest;
  useEffect(() => {
    if (importedManifest?.mask_available !== false) return;
    setShowBrainOnly(false); setShowImportedMask(false);
    if (viewerSource === "subject" && slice3DMode !== "plane") setSlice3DMode("plane");
  }, [importedManifest?.mask_available, viewerSource, slice3DMode]);
  const subjectAnnotationsAvailable =
    allenRegistrationState.status === "completed" &&
    Boolean(allenRegistrationState.hasNativeAssets);
  useEffect(() => {
    if (!spaceHydrating || !registrationState.hasViewerAssets || !spaceRegistrationLoaded || !spaceModalitiesLoaded) return;
    const unilateral = [...selectedRegions, ...(isolationSnapshot?.isolatedRegions ?? [])].some((entry) => entry.hemisphere && entry.hemisphere !== "both");
    if (viewerSource === "subject" && importedManifest?.native && subjectAnnotationsAvailable && unilateral && !nativeHemispheresReady) return;
    setSpaceHydrating(false);
  }, [spaceHydrating, registrationState.hasViewerAssets, spaceRegistrationLoaded, spaceModalitiesLoaded, selectedRegions, isolationSnapshot, viewerSource, importedManifest, subjectAnnotationsAvailable, nativeHemispheresReady]);
  const hemisphereSelectionAvailable = viewerSource === "allen" || Boolean(importedManifest?.native && nativeHemispheresReady && subjectAnnotationsAvailable);
  useEffect(() => { setNativeHemispheresReady(false); }, [registrationState.finishedAt, allenRegistrationState.finishedAt]);
  const scenePersistentDetailedRegions = useMemo(
    () => displayedDetailedRegions.filter((structure) => (
      viewerSource === "allen"
        ? structure.meshAvailable
        : subjectAnnotationsAvailable
          && allenRegistrationState.nativeRegionIds.includes(structure.id)
    )),
    [
      allenRegistrationState.nativeRegionIds,
      displayedDetailedRegions,
      subjectAnnotationsAvailable,
      viewerSource,
    ],
  );
  const exportableRegions = useMemo(() => {
    if (!detailedAnnotations) return [];
    const available = new Set(allenRegistrationState.nativeRegionIds);
    return detailedAnnotations.structures.filter((structure) => (
      structure.id !== 997 && (available.size === 0 || available.has(structure.id))
    ));
  }, [allenRegistrationState.nativeRegionIds, detailedAnnotations]);
  const filteredExportRegions = useMemo(() => {
    const query = regionExportSearch.trim().toLocaleLowerCase("en");
    if (!query) return exportableRegions;
    return exportableRegions.filter((structure) => (
      `${structure.name} ${structure.acronym} ${structure.id}`
        .toLocaleLowerCase("en")
        .includes(query)
    ));
  }, [exportableRegions, regionExportSearch]);

  useEffect(() => {
    if (viewerSource !== "subject") {
      setNativeSceneDetailedRegionId(null);
      return;
    }
    if (importedManifest?.native) return;
    const targetId = hoveredDetailedRegionId ?? (sceneHoveredRegionId === null ? selectedDetailedRegionId : null);
    if (targetId === null || hoveredDetailedRegionId === null) {
      setNativeSceneDetailedRegionId(targetId);
      return;
    }
    const delay = regionHoverDelay(subjectAllenDetailedRegionUrl(targetId, allenRegistrationState.finishedAt));
    if (delay === 0) {
      setNativeSceneDetailedRegionId(targetId);
      return;
    }
    const timer = window.setTimeout(() => {
      setNativeSceneDetailedRegionId(targetId);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [allenRegistrationState.finishedAt, hoveredDetailedRegionId, selectedDetailedRegionId, sceneHoveredRegionId, viewerSource, importedManifest?.native]);
  const sliceAnnotationsEnabled =
    viewerSource === "allen" || (viewerSource === "subject" && subjectAnnotationsAvailable);
  const nativeShape = importedManifest?.native?.shape;
  const nativeImageKey = `${registrationState.finishedAt ?? ""}:${nativeShape?.join("x") ?? ""}`;
  const nativeIndexes = useMemo(() => nativeShape
    ? resolveNativeSlicePositions(nativeSlicePositions, nativeShape, nativeImageKey) : null,
  [nativeSlicePositions, nativeShape, nativeImageKey]);
  const sliceIndexes = viewerSource === "subject" && nativeIndexes ? nativeIndexes : sliceIndexesBySource[viewerSource];
  const setSliceIndexes = useCallback((
    next:
      | Record<SlicePlane, number>
      | ((current: Record<SlicePlane, number>) => Record<SlicePlane, number>),
  ) => {
    if (viewerSource === "subject" && nativeShape) {
      setNativeSlicePositions((current) => {
        const indexes = resolveNativeSlicePositions(current, nativeShape, nativeImageKey);
        const updated = typeof next === "function" ? next(indexes) : next;
        return { imageKey: nativeImageKey, indexes: resolveNativeSlicePositions({ imageKey: nativeImageKey, indexes: updated }, nativeShape, nativeImageKey) };
      });
      return;
    }
    setSliceIndexesBySource((current) => ({
      ...current,
      [viewerSource]: typeof next === "function" ? next(current[viewerSource]) : next,
    }));
  }, [viewerSource, nativeShape, nativeImageKey]);
  const activeSliceCount = viewerSource === "subject" && importedManifest
    ? (nativeShape ? nativeSliceCounts(nativeShape) : importedManifest.slice_counts)[activePlane]
    : sliceCount(activePlane, sliceResolution);
  const sliceIndex = sliceIndexes[activePlane];
  const activeSliceSpacingMm = viewerSource === "subject" && importedManifest
    ? importedManifest.planes[activePlane].spacing_mm
    : resolutionMm(sliceResolution);
  const activeConnectivityInspection =
    connectivityPinnedInspection ?? connectivityHoverInspection;
  const connectivityAvailableForSource = viewerSource === "allen"
    ? connectivityState.hasViewerAssets
    : connectivityState.hasNativeViewerAssets;
  const inspectedConnectivityRegion = activeConnectivityInspection?.regionId
    ? REGION_BY_ID.get(activeConnectivityInspection.regionId) ?? null
    : null;
  useEffect(() => {
    let cancelled = false;
    fetch("/atlas/detailed-annotations.json")
      .then((response) => {
        if (!response.ok) throw new Error("Annotations Allen détaillées indisponibles");
        return response.json() as Promise<DetailedAnnotationManifest>;
      })
      .then((manifest) => {
        if (!cancelled) setDetailedAnnotations(manifest);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setHoveredDetailedRegionId(null);
    if (spaceHydrating) return;
    const detailedSelectionAvailable = viewerSource === "allen" || subjectAnnotationsAvailable;
    if (!detailedSelectionAvailable) {
      setSelectedRegions((current) => current.some((entry) => entry.detailed) ? current.filter((entry) => !entry.detailed) : current);
    }
  }, [activePlane, sliceIndex, sliceResolution, subjectAnnotationsAvailable, viewerSource, spaceHydrating]);
  useEffect(() => {
    if (!spaceHydrating && viewerSource === "subject" && !hemisphereSelectionAvailable) {
      setSelectedRegions((current) => current.some((entry) => entry.hemisphere && entry.hemisphere !== "both")
        ? current.filter((entry) => !entry.hemisphere || entry.hemisphere === "both") : current);
    }
  }, [viewerSource, hemisphereSelectionAvailable, spaceHydrating]);
  useEffect(() => {
    if (spaceHydrating || viewerSource !== "subject" || hemisphereSelectionAvailable || !isolationSnapshot?.isolatedRegions.some((entry) => entry.hemisphere && entry.hemisphere !== "both")) return;
    setWholeBrainVisible(isolationSnapshot.wholeBrainVisible);
    setVisibility(isolationSnapshot.visibility);
    setDisplayedDetailedRegionIds(isolationSnapshot.displayedDetailedRegionIds);
    setRegionVisibilityMode(isolationSnapshot.regionVisibilityMode);
    setIsolationSnapshot(null);
  }, [viewerSource, isolationSnapshot, hemisphereSelectionAvailable, spaceHydrating]);

  useEffect(() => {
    const closeImageMenu = (event: PointerEvent) => {
      for (const menu of [sessionMenuRef.current]) {
        if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
          menu.removeAttribute("open");
        }
      }
    };
    const closeImageMenuWithKeyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        for (const menu of [sessionMenuRef.current]) {
          if (!menu?.open) continue;
          event.preventDefault();
          menu.removeAttribute("open");
          menu.querySelector("summary")?.focus();
        }
      }
    };
    document.addEventListener("pointerdown", closeImageMenu);
    document.addEventListener("keydown", closeImageMenuWithKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closeImageMenu);
      document.removeEventListener("keydown", closeImageMenuWithKeyboard);
    };
  }, []);

  const selectRegion = useCallback((regionId: number | null, additive = false, hemisphere = hoveredHemisphere) => {
    setHoveredDetailedRegionId(null);
    setHoveredRegionId(null);
    setMenuHoveredRegionId(null);
    if (regionId !== null) {
      setVisibility((current) => ({ ...current, [regionId]: true }));
      setLastInspectedRegionId(regionId);
    }
    if (regionId !== null) setHoveredHemisphere(hemisphere);
    setSelectedRegions((current) => updateRegionSelection(current, regionId === null ? null : { id: regionId, detailed: false, hemisphere: hemisphereSelectionAvailable && !bilateralSelection ? hemisphere : "both" }, additive));
  }, [bilateralSelection, hoveredHemisphere, hemisphereSelectionAvailable]);

  const hoverRegionFromViewer = useCallback((regionId: number | null, hemisphere?: Hemisphere) => {
    if (regionId !== null) {
      if (hemisphere) setHoveredHemisphere(hemisphere);
      setLastInspectedRegionId(regionId);
    }
    setHoveredRegionId(regionId);
  }, []);

  const hoverDetailedRegion = useCallback((regionId: number | null, hemisphere?: Hemisphere) => {
    if (regionId !== null) {
      if (hemisphere) setHoveredHemisphere(hemisphere);
      setLastInspectedRegionId(regionId);
    }
    setHoveredDetailedRegionId(regionId);
  }, []);

  const selectDetailedRegion = useCallback((regionId: number | null, additive = false, hemisphere = hoveredHemisphere) => {
    const structure = regionId === null ? null : detailedStructureById.get(regionId) ?? null;
    const majorRegionId = structure ? majorRegionIdFor(structure) : null;
    if (regionId !== null) setHoveredHemisphere(hemisphere);
    setSelectedRegions((current) => updateRegionSelection(current, regionId === null ? null : { id: regionId, detailed: true, hemisphere: hemisphereSelectionAvailable && !bilateralSelection ? hemisphere : "both" }, additive));
    setHoveredRegionId(null);
    setHoveredDetailedRegionId(null);
    setMenuHoveredRegionId(null);
    setIsolatedRegionId(null);
    if (majorRegionId !== null) {
      setVisibility((visibilityState) => ({ ...visibilityState, [majorRegionId]: true }));
      setLastInspectedRegionId(majorRegionId);
    }
  }, [detailedStructureById, bilateralSelection, hoveredHemisphere, hemisphereSelectionAvailable]);

  const hoverMajorRegionFromNativeScene = useCallback((regionId: number | null) => {
    const structure = regionId === null ? null : detailedStructureById.get(regionId) ?? null;
    setHoveredDetailedRegionId(null);
    hoverRegionFromViewer(structure ? majorRegionIdFor(structure) : null);
  }, [detailedStructureById, hoverRegionFromViewer]);

  const hoverNativeRegion = useCallback((id: number | null, detailed: boolean, hemisphere: Hemisphere = "both") => {
    setMenuHoveredRegionId(null);
    if (detailed) { setHoveredRegionId(null); hoverDetailedRegion(id, hemisphere); }
    else { setHoveredDetailedRegionId(null); hoverRegionFromViewer(id, hemisphere); }
  }, [hoverDetailedRegion, hoverRegionFromViewer]);

  const selectNativeRegion = useCallback((id: number | null, detailed: boolean, additive = false, hemisphere: Hemisphere = "both") => {
    if (detailed) selectDetailedRegion(id, additive, hemisphere);
    else selectRegion(id, additive, hemisphere);
  }, [selectDetailedRegion, selectRegion]);

  const selectMajorRegionFromNativeScene = useCallback((regionId: number | null, additive = false, hemisphere?: Hemisphere) => {
    const structure = regionId === null ? null : detailedStructureById.get(regionId) ?? null;
    selectRegion(structure ? majorRegionIdFor(structure) : null, additive, hemisphere);
  }, [detailedStructureById, selectRegion]);

  const selectDetailedRegionFromTree = useCallback((structure: DetailedAnnotationStructure, additive = false, hemisphere: Hemisphere = "both") => {
    selectDetailedRegion(structure.id, additive, hemisphere);
  }, [selectDetailedRegion]);

  const hoverDetailedRegionFromTree = useCallback((structure: DetailedAnnotationStructure | null, hemisphere: Hemisphere = "both") => {
    if (structure === null) {
      setHoveredDetailedRegionId(null);
      setMenuHoveredRegionId(null);
      return;
    }
    setHoveredHemisphere(hemisphere);
    setLastInspectedRegionId(structure.id);
    setHoveredDetailedRegionId(structure.id);
    setMenuHoveredRegionId(majorRegionIdFor(structure));
  }, []);

  const inspectConnectivity = useCallback((inspection: ConnectivityInspection | null) => {
    if (connectivityPinnedInspection !== null) {
      return;
    }
    setConnectivityHoverInspection((current) => {
      if (current === inspection) return current;
      if (current === null || inspection === null) return inspection;
      const unchanged =
        current.plane === inspection.plane &&
        current.index === inspection.index &&
        current.regionId === inspection.regionId &&
        current.strengths.projection === inspection.strengths.projection &&
        current.strengths.injection === inspection.strengths.injection;
      return unchanged ? current : inspection;
    });
  }, [connectivityPinnedInspection]);

  const pinConnectivityInspection = useCallback((inspection: ConnectivityInspection | null) => {
    setConnectivityPinnedInspection(inspection);
    setConnectivityHoverInspection(null);
  }, []);

  const clearConnectivityInspection = useCallback(() => {
    setConnectivityPinnedInspection(null);
  }, []);

  const changeActivePlane = useCallback((plane: SlicePlane) => {
    if (sliceWheelFrame.current !== null) cancelAnimationFrame(sliceWheelFrame.current);
    if (sliceSliderFrame.current !== null) cancelAnimationFrame(sliceSliderFrame.current);
    sliceWheelDelta.current = 0;
    pendingWheelSteps.current = 0;
    pendingSliderIndex.current = null;
    sliceWheelFrame.current = null;
    sliceSliderFrame.current = null;
    setHoveredRegionId(null);
    setActivePlane(plane);
  }, []);

  useEffect(() => {
    if (!connectivityVisible) {
      setConnectivityHoverInspection(null);
      setConnectivityPinnedInspection(null);
      return;
    }
    setHoveredRegionId(null);
    setMenuHoveredRegionId(null);
  }, [connectivityVisible]);

  useEffect(() => {
    setConnectivityHoverInspection(null);
    setConnectivityPinnedInspection(null);
  }, [activePlane, sliceIndex, sliceResolution, viewerSource, connectivityState.experimentId, connectivityState.finishedAt, projectionVisible, injectionVisible]);

  const restoreWholeBrainDisplay = useCallback(() => {
    setWholeBrainVisible(true);
    setRegionVisibilityMode(false);
    setVisibility(Object.fromEntries(REGIONS.map((region) => [region.id, true])));
    setDisplayedDetailedRegionIds(new Set());
    setIsolationSnapshot(null);
  }, []);

  const toggleWholeBrain = () => {
    if (!wholeBrainVisible) {
      restoreWholeBrainDisplay();
      return;
    }
    setWholeBrainVisible(false);
    setRegionVisibilityMode(true);
  };

  const isolateSelectedRegion = () => {
    if (isolationSnapshot) {
      setWholeBrainVisible(isolationSnapshot.wholeBrainVisible);
      setVisibility(isolationSnapshot.visibility);
      setDisplayedDetailedRegionIds(isolationSnapshot.displayedDetailedRegionIds);
      setRegionVisibilityMode(isolationSnapshot.regionVisibilityMode);
      setIsolationSnapshot(null);
      return;
    }
    if (selectedRegions.length === 0) {
      return;
    }
    setIsolationSnapshot({
      isolatedRegions: [...selectedRegions],
      displayedDetailedRegionIds: new Set(displayedDetailedRegionIds),
      regionVisibilityMode,
      visibility: { ...visibility },
      wholeBrainVisible,
    });
    setWholeBrainVisible(false);
    setRegionVisibilityMode(true);
    setIsolatedRegionId(null);
    setVisibility(Object.fromEntries(
      REGIONS.map((region) => [region.id, selectedIds.has(region.id)]),
    ));
    setDisplayedDetailedRegionIds(
      new Set(selectedRegions.filter((entry) => !MAJOR_REGION_IDS.has(entry.id)).map((entry) => entry.id)),
    );
  };

  const clearSelectedRegion = useCallback(() => {
    setHoveredRegionId(null);
    setMenuHoveredRegionId(null);
    setSelectedRegions([]);
    setHoveredDetailedRegionId(null);
    setIsolatedRegionId(null);
  }, []);

  useEffect(() => {
    if (!hasRegionSelection) return;
    const release = (event: KeyboardEvent) => {
      const editing = event.target instanceof HTMLElement && Boolean(event.target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])"));
      if (!shouldReleaseRegionSelection(event, editing, Boolean(document.querySelector("[role='dialog'], [role='menu']")))) return;
      event.preventDefault();
      clearSelectedRegion();
    };
    document.addEventListener("keydown", release);
    return () => document.removeEventListener("keydown", release);
  }, [clearSelectedRegion, hasRegionSelection]);

  const resetRegionDisplay = () => {
    setBilateralSelection(false);
    setHoveredHemisphere("right");
    setWholeBrainVisible(true);
    setVisibility(Object.fromEntries(REGIONS.map((region) => [region.id, true])));
    setHoveredRegionId(null);
    setMenuHoveredRegionId(null);
    setLastInspectedRegionId(null);
    setSelectedRegions([]);
    setIsolatedRegionId(null);
    setHoveredDetailedRegionId(null);
    setDisplayedDetailedRegionIds(new Set());
    setRegionVisibilityMode(false);
    setIsolationSnapshot(null);
  };

  const resetWorkspaceDisplay = () => {
    setDissectionActive(false);
    setNativeSlicePositions(null);
    setIncludeZeroVoxels(false);
    setShowBrainOnly(false);
    const centeredAllenIndexes = Object.fromEntries(
      SLICE_PLANE_ORDER.map((plane) => [plane, Math.floor(sliceCount(plane, 25) / 2)]),
    ) as Record<SlicePlane, number>;
    setViewerSource("allen");
    setActivePlane("coronal");
    setSliceResolution(25);
    setSliceIndexesBySource((current) => ({
      ...current,
      allen: centeredAllenIndexes,
      subject: registrationState.viewerManifest
        ? Object.fromEntries(
            SLICE_PLANE_ORDER.map((plane) => [
              plane,
              Math.floor(registrationState.viewerManifest!.slice_counts[plane] / 2),
            ]),
          ) as Record<SlicePlane, number>
        : current.subject,
    }));
    setSlice3DMode("none");
    setClipDirection("positive");
    setBrainOpacity(0.35);
    setConnectivityVisible(false);
    setProjectionVisible(true);
    setInjectionVisible(true);
    setConnectivityOpacity(0.85);
    setConnectivityThreshold(0.05);
    setConnectivityHoverInspection(null);
    setConnectivityPinnedInspection(null);
    setShowImportedMask(true);
    setShowImportedAnnotations(true);
    setShowAllenRegionColors(true);
    setRegionSearch("");
    setSidebarCollapsed(false);
    setAddDataOpen(false);
    setRegistrationOpen(false);
    setAllenRegistrationOpen(false);
    setConnectivityOpen(false);
    setExperimentExplorerEnabled(false);
    setSelectedExperiment(null);
    setHoveredExperiment(null);
    setExperimentFilterRegion(false);
    sliceWheelDelta.current = 0;
    resetRegionDisplay();
    setSceneResetKey((current) => current + 1);
  };

  const exploreExperiments = () => {
    setViewerSource("allen");
    setSlice3DMode("none");
    setConnectivityVisible(false);
    setSelectedExperiment(null);
    setHoveredExperiment(null);
    setConnectivityPinnedInspection(null);
    setConnectivityHoverInspection(null);
    setTooltipRegionId(null);
    setExperimentExplorerEnabled(true);
    setExperimentFilterRegion(hasRegionSelection);
    setConnectivityOpen(false);
  };

  const openImageTask = (task: ImageTask) => {
    if (task === "image") setDataImportKind("image");
    setMyDataOpen(false);
    setAddDataOpen(false);
    setRegistrationOpen(task === "image");
    setAllenRegistrationOpen(task === "atlas");
    setModalitiesOpen(task === "modalities");
    setConnectivityOpen(task === "connectivity");
  };

  const imageWorkBusy = dissectionImportBusy || registrationPending || registrationState.status === "uploading"
    || registrationState.status === "running" || allenRegistrationState.status === "running"
    || modalityState.status === "uploading" || connectivityState.nativeStatus === "running";
  const imageWorkflow = (active: ImageTask) => registrationState.hasViewerAssets
    && !registrationFile && registrationState.viewerManifest?.import_mode !== "native" ? <ImageWorkflow
    stoppedTasks={{ image: registrationState.message === "Stopped by user", atlas: allenRegistrationState.message === "Stopped by user",
      modalities: modalityState.message === "Stopped by user", connectivity: connectivityState.nativeMessage === "Stopped by user" }}
    active={active} hasImage={registrationState.hasViewerAssets} hasRegions={subjectAnnotationsAvailable}
    hasExperiment={connectivityState.hasViewerAssets}
    modalityCount={modalityState.modalities.length} nativeConnectivity={connectivityState.hasNativeViewerAssets}
    importStatus={registrationState.status} atlasStatus={allenRegistrationState.status}
    modalityStatus={modalityState.status} nativeStatus={connectivityState.nativeStatus}
    busy={imageWorkBusy || registrationFile !== null} onNavigate={openImageTask}
  /> : null;

  const closeTaskDialogs = useCallback(() => {
    setPerformanceOpen(false);
    setMyDataOpen(false);
    setAddDataOpen(false);
    setRegistrationOpen(false);
    setAllenRegistrationOpen(false);
    setModalitiesOpen(false);
    setConnectivityOpen(false);
    setRegionExportOpen(false);
  }, []);
  const openMyData = () => { closeTaskDialogs(); setMyDataOpen(true); };
  const openDataImport = () => { closeTaskDialogs(); setDataImportKind("image"); setRegistrationOpen(true); };
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/spaces", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("Native space library unavailable. Restart the local server.");
      const payload = await response.json() as NativeSpaceLibrary;
      if (!controller.signal.aborted) { setSpaceLibrary(payload); setSpaceError(""); }
    }).catch((error) => { if (!controller.signal.aborted) setSpaceError(error instanceof Error ? error.message : "Native space library unavailable."); });
    return () => controller.abort();
  }, [myDataOpen, registrationState.finishedAt]);
  const activateNativeSpace = async (id: string) => {
    if (spaceSwitching || id === spaceLibrary?.activeId) return;
    setSpaceError(""); setSpaceSwitching(true);
    try {
      if (!flushSpaceSettings()) throw new Error("Could not save this space's view settings. Check browser storage before switching.");
      const response = await fetch(`/api/spaces/${encodeURIComponent(id)}/activate`, { method: "POST" });
      const payload = await response.json() as { message?: string };
      if (!response.ok) throw new Error(payload.message || "Could not switch native spaces.");
      reloadNativeSpace();
    } catch (error) { setSpaceError(error instanceof Error ? error.message : "Could not switch native spaces."); setSpaceSwitching(false); }
  };
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch("/api/tasks/status", { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json() as { running: boolean; dissection?: boolean };
        if (!cancelled) { setServerTasksRunning(payload.running); setDissectionImportBusy(Boolean(payload.dissection)); }
      } catch { /* The existing dialogs report server connectivity errors. */ }
    };
    void refresh();
    const timer = window.setInterval(refresh, 2000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);
  const stopAllTasks = async () => {
    if (stoppingTasks) return;
    setStoppingTasks(true);
    setStopTasksError(null);
    taskGeneration.current += 1;
    showCompletedImport.current = false;
    for (const controller of uploadControllers.current) controller.abort();
    const pendingRegionUrls = viewerSource === "subject"
      ? [...new Set([...selectedDetailedStructures, ...scenePersistentDetailedRegions, ...(nativeSceneDetailedRegion ? [nativeSceneDetailedRegion] : [])].map((region) => subjectAllenDetailedRegionUrl(region.id, allenRegistrationState.finishedAt)))] : [];
    setNativeSceneDetailedRegionId(null);
    setTooltipRegionId(null);
    resetRegionDisplay();
    try {
      const response = await fetch("/api/tasks/cancel", { method: "DELETE" });
      const payload = await response.json() as { message?: string; image: RegistrationState; registration: AllenRegistrationState; connectivity: ConnectivityState; modalities: ModalityState };
      if (!response.ok) throw new Error(payload.message ?? "Could not stop active tasks");
      if (pendingRegionUrls.length) (await import("./AtlasScene")).clearRegionMeshCache(pendingRegionUrls);
      setRegistrationState(payload.image);
      setAllenRegistrationState(payload.registration);
      setConnectivityState(payload.connectivity);
      setModalityState(payload.modalities);
      setServerTasksRunning(false);
      setImageUploadProgress(null);
      setModalityUploadProgress(null);
    } catch (error) { setStopTasksError(error instanceof Error ? error.message : "Could not stop active tasks"); }
    finally { setStoppingTasks(false); }
  };
  useDialogFocus(performanceOpen ? "performance-title" : myDataOpen ? "my-data-title" : registrationOpen ? "registration-title" : allenRegistrationOpen ? "allen-registration-title"
    : addDataOpen ? "add-data-title" : modalitiesOpen ? "modalities-title" : connectivityOpen ? "connectivity-title"
      : regionExportOpen ? "region-export-title" : null, closeTaskDialogs);

  const changeSliceResolution = useCallback((nextResolution: SliceResolution) => {
    if (viewerSource === "subject") {
      return;
    }
    if (nextResolution === sliceResolution) {
      return;
    }
    setHoveredRegionId(null);
    sliceWheelDelta.current = 0;
    setSliceIndexes((current) =>
      Object.fromEntries(
        SLICE_PLANE_ORDER.map((plane) => [plane, nearestAllenSliceIndex(
          current[plane] * sliceResolution, nextResolution, sliceCount(plane, nextResolution),
        )]),
      ) as Record<SlicePlane, number>,
    );
    setSliceResolution(nextResolution);
  }, [setSliceIndexes, sliceResolution, viewerSource]);

  const handleSliceWheel = (event: WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (event.ctrlKey) return;
    setHoveredRegionId(null);
    sliceWheelDelta.current += event.deltaY;

    const threshold = event.deltaMode === 1 ? 3 : 60;
    const availableSteps = Math.floor(Math.abs(sliceWheelDelta.current) / threshold);
    if (availableSteps === 0) {
      return;
    }

    const direction = sliceWheelDelta.current > 0 ? 1 : -1;
    const steps = Math.min(availableSteps, 4);
    sliceWheelDelta.current =
      availableSteps > steps
        ? 0
        : sliceWheelDelta.current - direction * steps * threshold;
    pendingWheelSteps.current += direction * steps;
    if (sliceWheelFrame.current === null) {
      sliceWheelFrame.current = requestAnimationFrame(() => {
        const offset = pendingWheelSteps.current;
        pendingWheelSteps.current = 0;
        sliceWheelFrame.current = null;
        setSliceIndexes((current) => ({
          ...current,
          [activePlane]: Math.min(
            activeSliceCount - 1,
            Math.max(0, current[activePlane] + offset),
          ),
        }));
      });
    }
  };

  const scheduleSliderIndex = useCallback((nextIndex: number) => {
    pendingSliderIndex.current = nextIndex;
    if (sliceSliderFrame.current !== null) return;
    sliceSliderFrame.current = requestAnimationFrame(() => {
      const index = pendingSliderIndex.current;
      pendingSliderIndex.current = null;
      sliceSliderFrame.current = null;
      if (index === null) return;
      setHoveredRegionId(null);
      setSliceIndexes((current) => ({ ...current, [activePlane]: index }));
    });
  }, [activePlane, setSliceIndexes]);

  useEffect(() => () => {
    if (sliceWheelFrame.current !== null) cancelAnimationFrame(sliceWheelFrame.current);
    if (sliceSliderFrame.current !== null) cancelAnimationFrame(sliceSliderFrame.current);
  }, []);

  useEffect(() => {
    // Native scalar slices are rendered from the volume, not the RARE image routes.
    if (viewerSource === "subject" && importedManifest?.native) return;
    const currentPosition = {
      index: sliceIndex,
      plane: activePlane,
      resolution: sliceResolution,
      source: viewerSource,
    };
    const previous = previousSlicePosition.current;
    const sameStack =
      previous?.plane === activePlane &&
      previous.resolution === sliceResolution &&
      previous.source === viewerSource;
    const direction = sameStack ? Math.sign(sliceIndex - previous.index) : 0;
    const offsets = direction === 0
      ? [-2, -1, 1, 2]
      : [direction, direction * 2, direction * 3, direction * 4, -direction];
    const nearbyIndexes = offsets
      .map((offset) => sliceIndex + offset)
      .filter((index) => index >= 0 && index < activeSliceCount);
    const assets: string[] = [];

    for (const index of nearbyIndexes) {
      if (viewerSource === "allen") {
        assets.push(sliceUrl(activePlane, index, sliceResolution));
        if (sliceAnnotationsEnabled) {
          assets.push(sliceMaskUrl(activePlane, index, sliceResolution));
        }
        if (detailedAnnotations) {
          assets.push(detailedAnnotationMaskUrl(activePlane, index, sliceResolution));
          assets.push(detailedAnnotationOutlineUrl(activePlane, index, sliceResolution));
        }
        if (connectivityVisible && connectivityState.viewerManifest) {
          if (projectionVisible) {
            assets.push(connectivityOverlayUrl(
              "projection",
              activePlane,
              index,
              sliceResolution,
              connectivityState.viewerManifest,
              connectivityState.finishedAt,
            ));
          }
          if (injectionVisible) {
            assets.push(connectivityOverlayUrl(
              "injection",
              activePlane,
              index,
              sliceResolution,
              connectivityState.viewerManifest,
              connectivityState.finishedAt,
            ));
          }
        }
      } else {
        assets.push(
          activeModality
            ? modalitySliceUrl(activeModality.id, activePlane, index, showBrainOnly)
            : showBrainOnly
              ? subjectSlice3DUrl(activePlane, index, registrationState.finishedAt)
              : subjectSliceUrl(activePlane, index, registrationState.finishedAt),
        );
        if (slice3DMode === "clip") {
          assets.push(subjectSlice3DUrl(activePlane, index, registrationState.finishedAt));
        }
        if (showImportedMask) {
          assets.push(subjectMaskOutlineUrl(activePlane, index, registrationState.finishedAt));
        }
        if (subjectAnnotationsAvailable) {
          assets.push(subjectAllenMaskUrl(activePlane, index, allenRegistrationState.finishedAt));
          assets.push(subjectAllenDetailedMaskUrl(
            activePlane,
            index,
            allenRegistrationState.finishedAt,
          ));
          if (showImportedAnnotations) {
            assets.push(subjectAllenDetailedOutlineUrl(
              activePlane,
              index,
              allenRegistrationState.finishedAt,
            ));
          }
        }
        if (connectivityVisible && connectivityState.hasNativeViewerAssets) {
          if (projectionVisible) {
            assets.push(nativeConnectivityOverlayUrl(
              "projection",
              activePlane,
              index,
              connectivityState.finishedAt,
              connectivityState.experimentId,
              connectivityState.nativeFinishedAt,
              connectivityState.nativeViewerManifest,
            ));
          }
          if (injectionVisible) {
            assets.push(nativeConnectivityOverlayUrl(
              "injection",
              activePlane,
              index,
              connectivityState.finishedAt,
              connectivityState.experimentId,
              connectivityState.nativeFinishedAt,
              connectivityState.nativeViewerManifest,
            ));
          }
        }
      }
    }

    preloadImages(assets);
    previousSlicePosition.current = currentPosition;
  }, [
    activePlane,
    activeModality,
    activeSliceCount,
    allenRegistrationState.finishedAt,
    connectivityState.finishedAt,
    connectivityState.nativeFinishedAt,
    connectivityState.nativeViewerManifest,
    connectivityState.hasNativeViewerAssets,
    connectivityState.viewerManifest,
    connectivityVisible,
    detailedAnnotations,
    injectionVisible,
    projectionVisible,
    registrationState.finishedAt,
    importedManifest?.native,
    showImportedAnnotations,
    showBrainOnly,
    showImportedMask,
    slice3DMode,
    sliceAnnotationsEnabled,
    sliceIndex,
    sliceResolution,
    subjectAnnotationsAvailable,
    viewerSource,
  ]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/import/status", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) {
          throw new Error("État de l'import indisponible");
        }
        return readImportResponse(response);
      })
      .then((nextState) => {
        if (!cancelled) {
          setRegistrationState(nextState);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshModalities = useCallback(async () => {
    const response = await fetch("/api/modalities/status", { cache: "no-store" });
    const nextState = await readModalityResponse(response);
    if (!response.ok) throw new Error(nextState.message);
    setModalityState(nextState);
    setSpaceModalitiesLoaded(true);
  }, []);

  useEffect(() => {
    if (modalityState.status !== "uploading") return;
    const timer = window.setInterval(() => { void refreshModalities().catch(() => undefined); }, 2000);
    return () => window.clearInterval(timer);
  }, [modalityState.status, refreshModalities]);

  useEffect(() => {
    setModalityCreatesMask(false);
    if (!registrationState.hasViewerAssets) {
      setRegistrationQC(false);
      setModalityState(INITIAL_MODALITY_STATE);
      return;
    }
    void refreshModalities().catch(() => undefined);
  }, [refreshModalities, registrationState.finishedAt, registrationState.hasViewerAssets]);

  useEffect(() => {
    if (!spaceModalitiesLoaded) return;
    if (
      activeModalityId !== null
      && !modalityState.modalities.some((modality) => modality.id === activeModalityId)
    ) {
      setActiveModalityId(null);
    }
  }, [activeModalityId, modalityState.modalities, spaceModalitiesLoaded]);

  useEffect(() => {
    if (!activeModality) return;
    if (modalityWindowInitialized.current === activeModality.id) return;
    modalityWindowInitialized.current = activeModality.id;
    setModalityMin(activeModality.percentiles[0]);
    setModalityMax(activeModality.percentiles[1]);
    setModalityPalette("gray");
    setModalityInverted(false);
  }, [activeModality?.id, activeModality?.percentiles[0], activeModality?.percentiles[1]]);

  useEffect(() => {
    if (!activeModality || activeModalitySliceKey === null) return;
    let cancelled = false;
    void loadModalitySlice(activeModality.id, activePlane, sliceIndexesBySource.subject[activePlane], registrationState.finishedAt ?? "")
      .then((data) => {
        if (!cancelled) setLoadedModalitySlice({ key: activeModalitySliceKey, data });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeModality, activeModalitySliceKey, activePlane, sliceIndexesBySource.subject, registrationState.finishedAt]);

  useEffect(() => {
    if (viewerSource !== "subject" || modalityState.modalities.length === 0) return;
    const index = sliceIndexesBySource.subject[activePlane];
    for (const modality of modalityState.modalities) {
      void loadModalitySlice(modality.id, activePlane, index, registrationState.finishedAt ?? "").catch(() => undefined);
    }
  }, [activePlane, modalityState.modalities, sliceIndexesBySource.subject, viewerSource, registrationState.finishedAt]);

  useEffect(() => {
    if (viewerSource !== "subject" || !activeModality || measuredRegionId === null) {
      setRegionStatisticsPending(false);
      setRegionStatistics(null);
      setRegionStatisticsError(null);
      return;
    }
    const controller = new AbortController();
    setRegionStatisticsPending(true);
    setRegionStatistics(null);
    setRegionStatisticsError(null);
    void fetch(
      `/api/modalities/${encodeURIComponent(activeModality.id)}/statistics/${measuredRegionId}${measurementQuery}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        const payload = await response.json() as RegionStatistics & { message?: string };
        if (!response.ok) throw new Error(payload.message ?? "Calcul impossible");
        if (!controller.signal.aborted) setRegionStatistics(payload);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setRegionStatisticsError(
          error instanceof Error ? error.message : "Le calcul des statistiques a échoué",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setRegionStatisticsPending(false);
      });
    return () => controller.abort();
  }, [activeModality, measuredRegionId, viewerSource, measurementQuery]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/allen-registration/status", { cache: "no-store" })
      .then(readAllenRegistrationResponse)
      .then((nextState) => {
        if (!cancelled) {
          setAllenRegistrationState(nextState);
          setSpaceRegistrationLoaded(true);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/connectivity/status", { cache: "no-store" })
      .then(readConnectivityResponse)
      .then((nextState) => {
        if (!cancelled) {
          setConnectivityState(nextState);
          if (nextState.experimentId) {
            setConnectivityExperimentId(String(nextState.experimentId));
          }
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const clearSubjectAnalysis = useCallback(() => {
    setAllenRegistrationState(INITIAL_ALLEN_REGISTRATION_STATE);
    setConnectivityState((current) => ({
      ...current,
      nativeStatus: "idle",
      nativeMessage: INITIAL_CONNECTIVITY_STATE.nativeMessage,
      nativeFinishedAt: null,
      nativeProgress: null,
      nativeLogTail: [],
      hasNativeViewerAssets: false,
      nativeViewerManifest: null,
    }));
  }, []);

  useEffect(() => {
    const revision = registrationState.finishedAt;
    if (registrationState.status === "failed") {
      showCompletedImport.current = false;
      return;
    }
    if (registrationState.status !== "completed" || !registrationState.hasViewerAssets || !registrationState.viewerManifest || !revision || activatedSubjectRevision.current === revision) {
      return;
    }
    const preserveView = restoredSpaceOnBoot.current && activatedSubjectRevision.current === null;
    activatedSubjectRevision.current = revision;
    setAddDataOpen(false);
    setNativeDataFile(null);
    setNativeDataError("");
    setNativeRgbRevision(0);
    setNativeTractRevision(0);
    setNativeDataKind("rgb");
    setImportMode(importTypeForManifest(registrationState.viewerManifest));
    if (preserveView) { setRegistrationFile(null); return; }
    setShowBrainOnly(false);
    setRegistrationFile(null);
    if (!registrationState.viewerManifest.native) setSliceIndexesBySource((current) => ({
      ...current,
      subject: Object.fromEntries(
        SLICE_PLANE_ORDER.map((plane) => [
          plane,
          Math.floor(registrationState.viewerManifest!.slice_counts[plane] / 2),
        ]),
      ) as Record<SlicePlane, number>,
    }));
    resetRegionDisplay();
    setSlice3DMode(registrationState.viewerManifest.mask_available === false ? "plane" : "none");
    if (showCompletedImport.current) {
      showCompletedImport.current = false;
      clearSubjectAnalysis();
      setConnectivityVisible(false);
      setViewerSource("subject");
    }
  }, [registrationState.status, registrationState.finishedAt, registrationState.hasViewerAssets, registrationState.viewerManifest, clearSubjectAnalysis]);

  useEffect(() => {
    if (
      registrationPending ||
      (registrationState.status !== "uploading" && registrationState.status !== "running")
    ) {
      return;
    }
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch("/api/import/status", { cache: "no-store" });
        if (!response.ok) {
          throw new Error("État de l'import indisponible");
        }
        const nextState = await readImportResponse(response);
        if (!cancelled) {
          setRegistrationState(nextState);
        }
      } catch (error) {
        if (!cancelled) {
          setRegistrationState((current) => ({
            ...current,
            status: "failed",
            message: error instanceof Error ? error.message : "Connexion à l'import impossible",
          }));
        }
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [registrationState.status, registrationPending]);

  useEffect(() => {
    if (allenRegistrationState.status !== "running") {
      return;
    }
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch("/api/allen-registration/status", { cache: "no-store" });
        const nextState = await readAllenRegistrationResponse(response);
        if (!cancelled) {
          setAllenRegistrationState(nextState);
        }
      } catch (error) {
        if (!cancelled) {
          setAllenRegistrationState((current) => ({
            ...current,
            status: "failed",
            message: error instanceof Error ? error.message : "Connexion au recalage impossible",
          }));
        }
      }
    };
    const timer = window.setInterval(refresh, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [allenRegistrationState.status]);

  useEffect(() => {
    if (connectivityState.status !== "running" && connectivityState.nativeStatus !== "running") {
      return;
    }
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch("/api/connectivity/status", { cache: "no-store" });
        const nextState = await readConnectivityResponse(response);
        if (!cancelled) {
          setConnectivityState(nextState);
          if (nextState.status === "completed" && nextState.hasViewerAssets) {
            setConnectivityVisible(true);
            if (nextState.nativeStatus === "completed" && nextState.hasNativeViewerAssets) {
              setViewerSource("subject");
              setConnectivityOpen(false);
            } else if (connectivityState.status === "running") {
              setViewerSource("allen");
              setConnectivityOpen(false);
            }
          }
        }
      } catch (error) {
        if (!cancelled) {
          setConnectivityState((current) => ({
            ...current,
            status: "failed",
            message: error instanceof Error ? error.message : "Connexion au module de connectivité impossible",
          }));
        }
      }
    };
    const timer = window.setInterval(refresh, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [connectivityState.nativeStatus, connectivityState.status]);

  const addNativeData = async () => {
    const generation = taskGeneration.current;
    if (!nativeDataFile || imageWorkBusy) return;
    setRegistrationPending(true);
    setNativeDataError("");
    try {
      const response = await uploadTaskFile(nativeDataKind === "rgb" ? "/api/import/rgb" : nativeDataKind === "fa" ? "/api/import/fa" : "/api/import/tractograms", nativeDataFile,
        { "X-File-Name": encodeURIComponent(nativeDataFile.name) }, setImageUploadProgress);
      const payload = await response.json() as { message?: string; image?: RegistrationState };
      if (!response.ok) throw new Error(payload.message ?? "Data import failed.");
      if (generation !== taskGeneration.current) return;
      if (nativeDataKind === "fa" && payload.image) setRegistrationState(payload.image);
      else if (nativeDataKind === "rgb") setNativeRgbRevision((value) => value + 1);
      else setNativeTractRevision((value) => value + 1);
      setNativeDataFile(null);
      setViewerSource("subject"); setAddDataOpen(false);
    } catch (error) {
      if (generation === taskGeneration.current) setNativeDataError(error instanceof Error ? error.message : "Data import failed.");
    } finally { setRegistrationPending(false); }
  };

  const startRegistration = async () => {
    const generation = taskGeneration.current;
    if (!registrationFile || !importMode) return;
    if (!flushSpaceSettings()) { window.alert("Could not save this space's view settings. Check browser storage before importing another space."); return; }
    setRegistrationPending(true);
    setRegistrationState((current) => ({
      ...current,
      status: "uploading",
      message: "Import de l'image",
      fileName: registrationFile.name,
    }));
    try {
      showCompletedImport.current = true;
      const response = await uploadTaskFile("/api/import/start", registrationFile,
        { "X-File-Name": encodeURIComponent(registrationFile.name), "X-Import-Mode": importMode }, setImageUploadProgress);
      const nextState = await readImportResponse(response);
      if (generation !== taskGeneration.current) return;
      setRegistrationState(nextState);
      if (!response.ok) {
        throw new Error(nextState.message);
      }
    } catch (error) {
      if (generation !== taskGeneration.current) return;
      showCompletedImport.current = false;
      setRegistrationState((current) => ({
        ...current,
        status: "failed",
        message: error instanceof Error ? error.message : "L'import n'a pas pu démarrer",
      }));
    } finally {
      setRegistrationPending(false);
    }
  };

  const startAllenRegistration = async () => {
    const generation = taskGeneration.current;
    setAllenRegistrationState((current) => ({
      ...current,
      status: "running",
      message: "Démarrage du recalage Allen",
      logTail: [],
    }));
    try {
      const response = await fetch("/api/allen-registration/start", { method: "POST" });
      const nextState = await readAllenRegistrationResponse(response);
      if (generation !== taskGeneration.current) return;
      setAllenRegistrationState(nextState);
      if (response.status === 409) {
        window.alert(t(nextState.message));
        return;
      }
      if (!response.ok) {
        throw new Error(nextState.message);
      }
    } catch (error) {
      if (generation !== taskGeneration.current) return;
      setAllenRegistrationState((current) => ({
        ...current,
        status: "failed",
        message: error instanceof Error ? error.message : "Le recalage n'a pas pu démarrer",
      }));
    }
  };

  const importModality = async () => {
    const generation = taskGeneration.current;
    if (!modalityFile || (!modalityCreatesMask && !modalityName.trim())) return;
    setModalityState((current) => ({
      ...current,
      status: "uploading",
      message: "Import et validation de la modalité",
    }));
    try {
      const response = await uploadTaskFile(modalityCreatesMask ? "/api/import/brain-mask" : "/api/modalities/import", modalityFile, {
          "X-File-Name": encodeURIComponent(modalityFile.name),
          "X-Modality-Name": encodeURIComponent(modalityName.trim()),
          "X-Modality-Alignment": "reference-aligned",
        }, setModalityUploadProgress);
      if (modalityCreatesMask) {
        const payload = await response.json() as { image?: RegistrationState; message?: string };
        if (generation !== taskGeneration.current) return;
        if (!response.ok || !payload.image) throw new Error(payload.message ?? "Brain mask preparation failed.");
        activatedSubjectRevision.current = payload.image.finishedAt;
        setRegistrationState(payload.image);
        setModalityState((current) => ({ ...current, status: "completed", message: "Brain mask ready" }));
        setModalityFile(null); setModalityCreatesMask(false); setModalitiesOpen(false);
        return;
      }
      const nextState = await readModalityResponse(response);
      if (generation !== taskGeneration.current) return;
      setModalityState(nextState);
      if (!response.ok) throw new Error(nextState.message);
      setModalityFile(null);
      setModalityName("");
      setActiveModalityId(null);
    } catch (error) {
      if (generation !== taskGeneration.current) return;
      setModalityState((current) => ({
        ...current,
        status: "failed",
        message: error instanceof Error ? error.message : "L'import de la modalité a échoué",
      }));
    }
  };

  const deleteModality = async (id: string) => {
    try {
      const response = await fetch(`/api/modalities/${encodeURIComponent(id)}`, { method: "DELETE" });
      const nextState = await readModalityResponse(response);
      if (!response.ok) throw new Error(nextState.message);
      setModalityState(nextState);
    } catch (error) {
      window.alert(t(error instanceof Error ? error.message : "La suppression a échoué"));
    }
  };

  const openRegionExport = () => {
    setRegionExportIds(new Set(selectedRegions.filter((entry) => !entry.hemisphere || entry.hemisphere === "both").map((entry) => entry.id)));
    setRegionExportSearch("");
    setRegionExportError(null);
    setRegionExportOpen(true);
  };

  const exportRegionValues = async () => {
    const generation = taskGeneration.current;
    const checkedRegionIds = [...(
      regionExportListRef.current?.querySelectorAll<HTMLInputElement>(
        'input[name="region-export-id"]:checked',
      ) ?? []
    )]
      .map((input) => Number(input.value))
      .filter((regionId) => Number.isSafeInteger(regionId) && regionId > 0);
    if (!activeModality || checkedRegionIds.length === 0) return;
    setRegionExportPending(true);
    setRegionExportError(null);
    try {
      const response = await fetch(
        `/api/modalities/${encodeURIComponent(activeModality.id)}/export-values${measurementQuery}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ regionIds: checkedRegionIds }),
        },
      );
      if (!response.ok) {
        const payload = await response.json() as { message?: string };
        throw new Error(payload.message ?? "Export impossible");
      }
      const blob = await response.blob();
      if (generation !== taskGeneration.current) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `gamebrain-${activeModality.name.replace(/[^a-zA-Z0-9_-]+/g, "-") || "modalite"}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      setRegionExportOpen(false);
    } catch (error) {
      if (generation !== taskGeneration.current) return;
      setRegionExportError(error instanceof Error ? error.message : "L'export a échoué");
    } finally {
      setRegionExportPending(false);
    }
  };

  const startConnectivity = async (
    requestedExperimentId?: number | string,
    requestedMetadata?: ConnectivitySearchResult,
  ) => {
    const generation = taskGeneration.current;
    const rawExperimentId = requestedExperimentId ?? connectivityExperimentId;
    const experimentId = Number(
      typeof rawExperimentId === "string" ? rawExperimentId.trim() : rawExperimentId,
    );
    if (!Number.isSafeInteger(experimentId) || experimentId <= 0) {
      setConnectivityState((current) => ({
        ...current,
        status: "failed",
        message: "Saisissez un identifiant d'expérience Allen valide",
      }));
      return;
    }
    setConnectivityExperimentId(String(experimentId));
    setConnectivityState((current) => ({
      ...current,
      status: "running",
      message: `Chargement de l'expérience Allen ${experimentId}`,
      logTail: [],
      experimentId,
      metadata: requestedMetadata ?? null,
    }));
    try {
      const response = await fetch("/api/connectivity/start", {
        method: "POST",
        headers: { "X-Experiment-Id": String(experimentId) },
      });
      const nextState = await readConnectivityResponse(response);
      if (generation !== taskGeneration.current) return;
      setConnectivityState({
        ...nextState,
        metadata: nextState.metadata ?? requestedMetadata ?? null,
      });
      if (!response.ok) {
        throw new Error(nextState.message);
      }
      if (nextState.status === "completed" && nextState.hasViewerAssets) {
        setExperimentExplorerEnabled(false);
        setHoveredExperiment(null);
        setConnectivityVisible(true);
        setViewerSource(viewerSource === "subject" && nextState.hasNativeViewerAssets ? "subject" : "allen");
        setConnectivityOpen(false);
      }
    } catch (error) {
      if (generation !== taskGeneration.current) return;
      setConnectivityState((current) => ({
        ...current,
        status: "failed",
        message: error instanceof Error ? error.message : "L'expérience n'a pas pu être chargée",
      }));
    }
  };

  const searchConnectivityExperiments = async () => {
    const structure = connectivityRegionQuery.trim();
    if (!structure) {
      setConnectivitySearchStatus("failed");
      setConnectivitySearchMessage("Saisissez une région Allen");
      return;
    }
    setConnectivitySearchStatus("loading");
    setConnectivitySearchMessage("Recherche des expériences Allen");
    setConnectivitySearchResults([]);
    try {
      const response = await fetch(
        `/api/connectivity/search?structure=${encodeURIComponent(structure)}`,
        { cache: "no-store" },
      );
      const payload = await response.json() as ConnectivitySearchResponse;
      if (!response.ok) {
        throw new Error(payload.message);
      }
      setConnectivitySearchResults(payload.results);
      setConnectivitySearchStatus("completed");
      setConnectivitySearchMessage(payload.message);
      setConnectivityState((current) => current.status === "failed"
        && current.message === "Saisissez un identifiant d'expérience Allen valide"
        ? {
            ...current,
            status: current.hasViewerAssets ? "completed" : "idle",
            message: current.hasViewerAssets
              ? `Expérience Allen ${current.experimentId} prête`
              : "Sélectionnez une expérience Allen",
          }
        : current);
    } catch (error) {
      setConnectivitySearchStatus("failed");
      setConnectivitySearchMessage(
        error instanceof Error ? error.message : "La recherche Allen a échoué",
      );
    }
  };

  const startNativeConnectivity = async () => {
    const generation = taskGeneration.current;
    setConnectivityState((current) => ({
      ...current,
      nativeStatus: "running",
      nativeMessage: "Projection de la connectivité vers l'image",
      nativeLogTail: [],
    }));
    try {
      const response = await fetch("/api/connectivity/native/start", { method: "POST" });
      const nextState = await readConnectivityResponse(response);
      if (generation !== taskGeneration.current) return;
      setConnectivityState(nextState);
      if (!response.ok) throw new Error(nextState.nativeMessage);
    } catch (error) {
      if (generation !== taskGeneration.current) return;
      setConnectivityState((current) => ({
        ...current,
        nativeStatus: "failed",
        nativeMessage: error instanceof Error ? error.message : "La projection native a échoué",
      }));
    }
  };

  const deleteImportedImage = async () => {
    try {
      const response = await fetch("/api/import/current", { method: "DELETE" });
      const nextState = await readImportResponse(response);
      if (!response.ok) {
        throw new Error(nextState.message);
      }
      clearSpaceSettings();
      reloadNativeSpace();
    } catch (error) {
      window.alert(t(error instanceof Error ? error.message : "L'image n'a pas pu être supprimée"));
    }
  };

  const resetEntireSession = async () => {
    const confirmed = window.confirm(
      "Delete ALL native spaces, attached data, registrations, connectivity calculations and personal dissection data? Built-in reference specimens will be kept. This cannot be undone.",
    );
    if (!confirmed) return;
    try {
      const response = await fetch("/api/session", { method: "DELETE" });
      const payload = await response.json() as { ok: boolean; message: string };
      if (!response.ok || !payload.ok) throw new Error(payload.message);
      clearSpaceSettings(true);
      window.location.reload();
    } catch (error) {
      window.alert(t(error instanceof Error ? error.message : "La réinitialisation complète a échoué"));
    }
  };

  const connectivitySliceSource = (layer: "projection" | "injection") => {
    if (!connectivityVisible || (layer === "projection" ? !projectionVisible : !injectionVisible)) return undefined;
    if (viewerSource === "allen" && connectivityState.viewerManifest) {
      return connectivityOverlayUrl(layer, activePlane, sliceIndex, sliceResolution, connectivityState.viewerManifest, connectivityState.finishedAt);
    }
    if (viewerSource === "subject" && connectivityState.hasNativeViewerAssets) {
      return nativeConnectivityOverlayUrl(layer, activePlane, sliceIndex, connectivityState.finishedAt, connectivityState.experimentId, connectivityState.nativeFinishedAt, connectivityState.nativeViewerManifest);
    }
    return undefined;
  };
  const connectivitySliceProjectionSrc = connectivitySliceSource("projection");
  const connectivitySliceInjectionSrc = connectivitySliceSource("injection");
  const zeroPolicyControl = (
    <label className="measurement-zero-policy" title="Include finite zero values, including any zero padding in the modality.">
      <input type="checkbox" checked={includeZeroVoxels} disabled={regionExportPending}
        onChange={(event) => setIncludeZeroVoxels(event.currentTarget.checked)} />
      Include zero voxels
    </label>
  );
  const sliceAnnotationOutlineSrc = viewerSource === "allen" && showAllenRegionColors
    ? detailedAnnotationOutlineUrl(activePlane, sliceIndex, sliceResolution)
    : viewerSource === "subject" && subjectAnnotationsAvailable && showImportedAnnotations
      ? subjectAllenDetailedOutlineUrl(activePlane, sliceIndex, allenRegistrationState.finishedAt)
      : undefined;

  const regionSidebar = <RegionSidebar available={sliceAnnotationsEnabled} structures={detailedAnnotations?.structures ?? []}
    detailRegion={detailRegion} selections={selectedRegions} selectedId={selectedDetailedRegionId ?? selectedRegionId}
    selectedIds={selectedIds} selectedSides={selectedSideLabels} hemisphereControls={hemisphereSelectionAvailable}
    bilateral={bilateralSelection} onBilateral={setBilateralSelection} search={regionSearch} onSearch={setRegionSearch}
    wholeBrainVisible={wholeBrainVisible} onWholeBrain={toggleWholeBrain} onReset={resetRegionDisplay}
    onHover={hoverDetailedRegionFromTree} onSelect={selectDetailedRegionFromTree}
    isolated={Boolean(isolationSnapshot)} onIsolate={isolateSelectedRegion}
    onRemove={(entry) => setSelectedRegions((current) => current.filter((item) => regionSelectionKey(item) !== regionSelectionKey(entry)))}
    regionById={detailedStructureById} />;

  const renderSliceToolbar = (native = false) => (
          <SliceToolbar
            onProjectConnectivity={() => openImageTask("connectivity")}
            inspectionMode={native || (viewerSource === "subject" && registrationQC && subjectAnnotationsAvailable)}
            orientationVisible={!native}
            onExploreExperiments={exploreExperiments}
            onReturnToExperiment={() => {
              setExperimentExplorerEnabled(false);
              setHoveredExperiment(null);
              setConnectivityVisible(true);
            }}
            library={
              <ConnectivityLibrary
                experiments={downloadedConnectivity}
                activeId={connectivityState.experimentId}
                disabled={connectivityState.status === "running" || connectivityState.nativeStatus === "running"}
                error={connectivityLibraryError}
                onSelect={(id) => {
                  const metadata = downloadedConnectivity.find((entry) => entry.id === id)?.metadata
                    ?? experimentCatalogue.find((entry) => entry.id === id);
                  void startConnectivity(id, metadata ?? undefined);
                }}
              />
            }
            activePlane={activePlane}
            connectivityAvailable={connectivityAvailableForSource}
            connectivityControlsVisible={!experimentExplorerActive}
            connectivityOpacity={connectivityOpacity}
            connectivityState={connectivityState}
            connectivityThreshold={connectivityThreshold}
            connectivityVisible={connectivityVisible}
            injectionVisible={injectionVisible}
            modalityControlsVisible={viewerSource === "subject" && !registrationQC && activeModality !== null}
            modalityInverted={modalityInverted}
            modalityMax={modalityMax}
            modalityMin={modalityMin}
            modalityPalette={modalityPalette}
            projectionVisible={projectionVisible}
            showAllenRegionColors={showAllenRegionColors}
            showBrainOnly={showBrainOnly}
            brainMaskAvailable={viewerSource !== "subject" || importedManifest?.mask_available !== false}
            showImportedAnnotations={showImportedAnnotations}
            showImportedMask={showImportedMask}
            sliceResolution={sliceResolution}
            subjectAnnotationsAvailable={subjectAnnotationsAvailable}
            viewerSource={viewerSource}
            onConnectivityOpacityChange={setConnectivityOpacity}
            onConnectivityThresholdChange={setConnectivityThreshold}
            onConnectivityVisibleChange={setConnectivityVisible}
            onInjectionVisibleChange={setInjectionVisible}
            onModalityInvertedChange={setModalityInverted}
            onModalityMaxChange={setModalityMax}
            onModalityMinChange={setModalityMin}
            onModalityPaletteChange={setModalityPalette}
            onModalitySettingsReset={() => {
              if (activeModality) {
                setModalityMin(activeModality.percentiles[0]);
                setModalityMax(activeModality.percentiles[1]);
              }
              setModalityPalette("gray");
              setModalityInverted(false);
            }}
            onPlaneChange={changeActivePlane}
            onProjectionVisibleChange={setProjectionVisible}
            onResolutionChange={changeSliceResolution}
            onShowAllenRegionColorsChange={setShowAllenRegionColors}
            onShowBrainOnlyChange={setShowBrainOnly}
            onShowImportedAnnotationsChange={setShowImportedAnnotations}
            onShowImportedMaskChange={setShowImportedMask}
          />
  );

  return (
    <main className="app-shell" inert={stoppingTasks} aria-busy={stoppingTasks}>
      <header className="topbar">
        <div className="topbar-heading">
        <GuidedHelp />
        <div className="title-block">
          <p className="eyebrow">
            {dissectionActive ? "Photogrammetry" : viewerSource === "subject" ? t("Image NIfTI importée") : t(`Allen Mouse Brain Atlas / ${sliceResolution} um`)}
          </p>
          <h1>{dissectionActive ? "Dissection" : t("Atlas anatomique")}</h1>
        </div>
        </div>
        <div className="topbar-actions">
          {(registrationState.hasViewerAssets || dissectionSeries) && (
            <div className="source-selector" role="group" aria-label={t("Image affichée")}>
              <button
                aria-pressed={!dissectionActive && viewerSource === "allen"}
                className={!dissectionActive && viewerSource === "allen" ? "is-active" : undefined}
                onClick={() => { setDissectionActive(false); setViewerSource("allen"); }}
                type="button"
              >{t("Allen")}</button>
              {registrationState.hasViewerAssets && <button
                data-tour="native-view"
                aria-pressed={!dissectionActive && viewerSource === "subject"}
                className={!dissectionActive && viewerSource === "subject" ? "is-active" : undefined}
                onClick={() => {
                  setSlice3DMode("none");
                  setDissectionActive(false);
                  setViewerSource("subject");
                }}
                type="button"
              >{t("Image importée")}</button>}
              {dissectionSeries && <button type="button"
                aria-pressed={dissectionActive} className={dissectionActive ? "is-active" : undefined}
                onClick={() => setDissectionActive(true)}>Dissection</button>}
            </div>
          )}
          {!dissectionActive && <button
            data-tour="connectivity-entry"
            className={`global-reset-button connectivity-button${connectivityVisible ? " is-active" : ""}`}
            type="button"
            onClick={() => setConnectivityOpen(true)}
          >{t("Connectivité")}</button>}
          {!dissectionActive && <NativeSpaceSwitcher library={spaceLibrary} busy={imageWorkBusy || serverTasksRunning || regionStatisticsPending || regionExportPending || spaceSwitching} onSelect={(id) => void activateNativeSpace(id)} />}
          {spaceError && !myDataOpen && <span role="alert" className="stop-tasks-error">{spaceError}</span>}
          {stopTasksError && <span role="alert" className="stop-tasks-error">{stopTasksError}</span>}
          {!registrationState.hasViewerAssets || dissectionActive ? (
            <button
              className="registration-button"
              data-tour="data-entry"
              type="button"
              onClick={() => { if (dissectionActive) setDataImportKind("dissection"); setRegistrationOpen(true); }}
            >
              Import data
            </button>
          ) : (
            <button type="button" data-tour="data-entry" data-help-entry="my-data" className="registration-button my-data-button" onClick={openMyData}>
              My data<span className={`image-menu-status${subjectAnnotationsAvailable ? " is-ready" : ""}${allenRegistrationState.status === "running" ? " is-running" : ""}`} aria-hidden="true" />
            </button>
          )}
          {viewerSource === "subject" && activeModality && subjectAnnotationsAvailable && (
            <button
              className="global-reset-button"
              type="button"
              onClick={openRegionExport}
              data-tour="export-values"
            >{t("Exporter les valeurs")}</button>
          )}
          <details className="image-menu session-menu" ref={sessionMenuRef}>
            <summary>{t("Session")}</summary>
            <div className="image-menu-popover">
              <button type="button" onClick={(event) => {
                event.currentTarget.closest("details")?.removeAttribute("open");
                closeTaskDialogs(); setPerformanceOpen(true);
              }}><Activity size={15} aria-hidden="true" />{performanceState.recording ? "Performance · Recording" : "Performance check"}</button>
              <button type="button" className="is-danger"
                disabled={stoppingTasks || !(serverTasksRunning || imageWorkBusy || connectivityState.status === "running" || regionStatisticsPending || regionExportPending)}
                title="Stop active imports and calculations"
                onClick={(event) => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                  void stopAllTasks();
                }}>
                <Square size={14} aria-hidden="true" />{stoppingTasks ? "Stopping…" : "Stop"}
              </button>
              <button type="button" onClick={(event) => {
                event.currentTarget.closest("details")?.removeAttribute("open");
                resetWorkspaceDisplay();
              }}><RotateCcw size={15} aria-hidden="true" /> {t("Rétablir l'affichage")}</button>
              <button className="is-danger" type="button" onClick={(event) => {
                event.currentTarget.closest("details")?.removeAttribute("open");
                void resetEntireSession();
              }}>{t("Supprimer les données de session")}</button>
            </div>
          </details>
        </div>
      </header>
      {performanceOpen && <PerformanceDialog onClose={() => setPerformanceOpen(false)} />}
      {myDataOpen && registrationState.hasViewerAssets && <MyDataDialog image={registrationState} registration={allenRegistrationState}
        modalities={modalityState.modalities} busy={imageWorkBusy || serverTasksRunning || regionStatisticsPending || regionExportPending || spaceSwitching} onClose={() => setMyDataOpen(false)}
        spaces={spaceLibrary} spaceError={spaceError} switching={spaceSwitching} onActivateSpace={(id) => void activateNativeSpace(id)}
        onViewReference={() => { setDissectionActive(false); setViewerSource("subject"); setActiveModalityId(null); setRegistrationQC(false); closeTaskDialogs(); }}
        onImportSpace={openDataImport} onImportData={openDataImport}
        onAdd={() => { closeTaskDialogs(); if (registrationState.viewerManifest?.import_mode === "native") setAddDataOpen(true); else setModalitiesOpen(true); }}
        onRegistration={() => openImageTask("atlas")}
        onDeleteReference={() => { if (window.confirm("Remove ONLY this native space and its attached data? Other spaces will be kept.")) { closeTaskDialogs(); void deleteImportedImage(); } }}
        onViewModality={(id) => { setDissectionActive(false); setViewerSource("subject"); setActiveModalityId(id); setRegistrationQC(false); closeTaskDialogs(); }}
        onDeleteModality={(id) => { if (window.confirm("Remove this modality and its generated data?")) void deleteModality(id); }} />}
      {registrationOpen && (
        <div className="registration-overlay" role="presentation">
          <section
            aria-labelledby="registration-title"
            aria-modal="true"
            className="registration-dialog data-import-dialog"
            role="dialog"
          >
            <header className="registration-dialog-header">
              <div>
                <h2 id="registration-title">Import data</h2>
              </div>
              <button
                aria-label={t("Fermer")}
                className="dialog-close"
                type="button"
                onClick={() => setRegistrationOpen(false)}
              >{t("×")}</button>
            </header>
            <label className="data-import-kind" data-tour="import-kind"><span>Data type</span><select aria-label="Import data type" value={dataImportKind} disabled={imageWorkBusy}
              onChange={(event) => setDataImportKind(event.currentTarget.value as "image" | "dissection")}>
              <option value="image">Reference image (NIfTI)</option><option value="dissection">Dissection mesh</option>
            </select></label>
            {dataImportKind === "dissection" ? <DissectionImportPanel disabled={imageWorkBusy} onClose={() => setRegistrationOpen(false)} onStop={() => void stopAllTasks()}
              onOpen={async (stage, specimen) => {
                if (specimen) {
                  const response = await fetch("/api/dissection/specimens", { cache: "no-store" });
                  const result = await response.json() as { specimens?: DissectionSeries[] };
                  if (!response.ok || !result.specimens?.some((entry) => entry.id === specimen)) throw new Error("Reference surfaces unavailable.");
                  setReferenceDissections(result.specimens); setDissectionSpecimenId(specimen); setDissectionActive(true); setRegistrationOpen(false);
                  return;
                }
                const response = await fetch("/api/dissection/stages", { cache: "no-store" });
                const result = await response.json() as { series: DissectionSeries | null };
                if (!response.ok || !result.series) throw new Error("Dissection surfaces unavailable.");
                setDissectionInitialStage(stage ?? result.series.stages.at(-1)?.stage);
                setDissectionSeries(result.series); setDissectionSpecimenId(result.series.id); setDissectionActive(true); setRegistrationOpen(false);
              }} /> : <>
            <div className="registration-dialog-body">
              {registrationState.hasViewerAssets && <button type="button" className="workflow-text-action" onClick={openMyData}><ArrowLeft size={14} />My data</button>}
              {imageWorkflow("image")}
              {dissectionSeries && <button type="button" className="workflow-text-action" onClick={() => { setDissectionActive(true); setRegistrationOpen(false); }}>Open dissection surfaces</button>}
              <div className="registration-dataset">
                <div>
                  <strong>
                    {registrationFile?.name ?? registrationState.fileName ?? t("Aucune image sélectionnée")}
                  </strong>
                  <span>{registrationFile ? `${(registrationFile.size / 1024 / 1024).toFixed(1)} MB · NIfTI` : t("Image de référence · espace natif")}</span>
                </div>
              </div>

              <label className="registration-file-picker">
                <input
                  type="file"
                  aria-label={t("Image NIfTI à importer")}
                  accept=".nii,.nii.gz,application/gzip"
                  disabled={registrationState.status === "uploading" || registrationState.status === "running"}
                  onClick={(event) => {
                    event.currentTarget.value = "";
                  }}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0] ?? null;
                    setRegistrationFile(file);
                    setNativeDataError("");
                    const suggested = file ? suggestedImageType(file.name) : "";
                    setImportMode(file ? suggested : importTypeForManifest(registrationState.viewerManifest));
                    setRegistrationState((current) => ({
                      ...current,
                      status: file ? "idle" : current.status,
                      message: file ? "Image prête pour l'import" : current.message,
                    }));
                  }}
                />
                <span>{registrationFile ? t("Changer d'image") : t("Choisir une image")}</span>
                <small>{t(".nii ou .nii.gz")}</small>
              </label>
              {(registrationFile || registrationState.hasViewerAssets) && <label className="import-image-type">
                <span>Image type</span>
                <select value={registrationFile ? importMode : importTypeForManifest(registrationState.viewerManifest)}
                  disabled={imageWorkBusy || !registrationFile}
                  onChange={(event) => setImportMode(event.currentTarget.value as ImageImportType)}>
                  <option value="">Choose image type</option>
                  <option value="image">NIfTI image (without automatic extraction)</option>
                  <option value="allen">T2-weighted anatomy (automatic brain mask)</option>
                  <option value="native">FA / diffusion scalar image</option>
                  <option value="rgb">RGB image</option>
                </select>
              </label>}
              {registrationFile && registrationState.hasViewerAssets && !imageWorkBusy && (
                <button type="button" className="workflow-text-action" onClick={() => {
                  setRegistrationFile(null);
                  setImportMode(importTypeForManifest(registrationState.viewerManifest));
                  setNativeDataError("");
                  setRegistrationState((current) => ({ ...current, status: "completed", message: "Image disponible" }));
                }}>{t("Conserver l'image actuelle")}</button>
              )}
              <WorkflowStatus
                onStop={() => void stopAllTasks()} stopping={stoppingTasks}
                progress={imageUploadProgress ?? registrationState.progress}
                status={registrationPending ? "running" : registrationState.status}
                title={registrationState.status === "failed" ? t("Import interrompu")
                  : registrationState.status === "uploading" ? t("Transfert de l'image")
                    : registrationPending || registrationState.status === "running" ? importMode === "native" || importMode === "rgb" || importMode === "image" ? "Preparing native image" : t("Préparation du cerveau et des coupes")
                      : registrationFile ? t("Image prête à importer")
                        : registrationState.hasViewerAssets ? t("Image disponible") : t("Choisir une image NIfTI")}
                message={registrationState.message} logs={registrationFile && registrationState.status === "idle" ? [] : registrationState.logTail}
              />
            </div>
            <footer className="registration-dialog-actions">
              {registrationState.hasViewerAssets && (
                <button
                  type="button"
                  onClick={() => {
                    setDissectionActive(false);
                    setSlice3DMode("none");
                    setViewerSource("subject");
                    setRegistrationOpen(false);
                  }}
                >{t("Afficher l’image")}</button>
              )}
              <button type="button" onClick={() => setRegistrationOpen(false)}>
                {imageWorkBusy ? t("Continuer en arrière-plan") : t("Fermer")}
              </button>
              <button
                className="is-primary"
                type="button"
                disabled={!registrationFile || !importMode || imageWorkBusy || Boolean(spaceLibrary && spaceLibrary.spaces.length >= spaceLibrary.limit)}
                onClick={() => { if (registrationFile) void startRegistration(); }}
              >
                {registrationState.status === "uploading"
                  ? t("Import en cours")
                  : registrationPending || registrationState.status === "running"
                  ? t("Préparation en cours")
                  : registrationFile && registrationState.status === "failed" ? t("Réessayer l'import") : "Import native space"}
              </button>
            </footer>
            </>}
          </section>
        </div>
      )}
      {addDataOpen && registrationState.hasViewerAssets && <AddNativeDataDialog
        reference={registrationState.fileName ?? "Native reference"} file={nativeDataFile} busy={imageWorkBusy}
        stopping={stoppingTasks} error={nativeDataError} progress={imageUploadProgress}
        kind={nativeDataKind} onKind={(kind) => { setNativeDataKind(kind); setNativeDataError(""); }}
        onBack={openMyData} faSource={registrationState.viewerManifest?.native?.fa?.source_file}
        onFile={(file) => { setNativeDataFile(file); setNativeDataError(""); }}
        onAdd={() => void addNativeData()}
        onClose={() => setAddDataOpen(false)} onStop={() => void stopAllTasks()} />}
      {allenRegistrationOpen && (
        <div className="registration-overlay" role="presentation">
          <section
            aria-labelledby="allen-registration-title"
            aria-modal="true"
            className="registration-dialog"
            role="dialog"
          >
            <header className="registration-dialog-header">
              <div>
                <h2 id="allen-registration-title">{t("Recalage Allen")}</h2>
              </div>
              <button
                aria-label={t("Fermer")}
                className="dialog-close"
                type="button"
                onClick={() => setAllenRegistrationOpen(false)}
              >{t("×")}</button>
            </header>
            <div className="registration-dialog-body">
              {imageWorkflow("atlas")}
              <button type="button" className="workflow-text-action" onClick={openMyData}><ArrowLeft size={14} />My data</button>
              {registrationState.viewerManifest?.native?.image_kind === "rgb" && !registrationState.viewerManifest.native.fa ? <p role="note">A scalar reference (FA) is required for Allen registration. RGB-derived intensity is display-only.</p>
                : registrationState.viewerManifest?.import_mode === "native" && <p role="note">Experimental FA registration. Images, RGB and tractograms stay in native space. Inspect the affine and deformed atlas before using regions for analysis.</p>}
              <div className="registration-dataset">
                <div>
                  <strong>{registrationState.fileName ?? t("Image importée")}</strong>
                  <span>{t("Atlas Allen CCF 2017 · espace natif de l'image")}</span>
                </div>
              </div>
              <WorkflowStatus status={allenRegistrationState.status}
                onStop={() => void stopAllTasks()} stopping={stoppingTasks}
                progress={allenRegistrationState.progress}
                title={allenRegistrationState.status === "running" ? t("Recalage et préparation des régions en cours")
                  : allenRegistrationState.status === "failed" ? t("Recalage interrompu")
                    : subjectAnnotationsAvailable ? t("Régions Allen disponibles")
                      : allenRegistrationState.status === "completed" ? t("Régions à préparer") : t("Recalage non lancé")}
                message={allenRegistrationState.message} logs={allenRegistrationState.logTail} />
            </div>
            <footer className="registration-dialog-actions">
              <button type="button" onClick={() => setAllenRegistrationOpen(false)}>
                {allenRegistrationState.status === "running" ? t("Continuer en arrière-plan") : t("Fermer")}
              </button>
              <button
                className={subjectAnnotationsAvailable ? undefined : "is-primary"}
                type="button"
                disabled={imageWorkBusy || !registrationState.hasViewerAssets || registrationState.viewerManifest?.mask_available === false || (registrationState.viewerManifest?.native?.image_kind === "rgb" && !registrationState.viewerManifest.native.fa)}
                onClick={() => {
                  if (!subjectAnnotationsAvailable || window.confirm(t("Relancer le recalage et recalculer les régions Allen de cette image ?"))) {
                    void startAllenRegistration();
                  }
                }}
              >
                {subjectAnnotationsAvailable
                  ? t("Recalculer les régions")
                  : allenRegistrationState.status === "completed"
                    ? t("Préparer les régions")
                    : allenRegistrationState.status === "failed" ? t("Réessayer le recalage") : t("Lancer le recalage")}
              </button>
              {subjectAnnotationsAvailable && <button type="button" className="is-primary" onClick={() => {
                setViewerSource("subject");
                setShowImportedAnnotations(true);
                setAllenRegistrationOpen(false);
              }}>{t("Voir les régions")}</button>}
            </footer>
          </section>
        </div>
      )}
      {modalitiesOpen && (
        <div className="registration-overlay" role="presentation">
          <section
            aria-labelledby="modalities-title"
            aria-modal="true"
            className="registration-dialog modalities-dialog"
            role="dialog"
          >
            <header className="registration-dialog-header">
              <div>
                <h2 id="modalities-title">{t("Modalités")}</h2>
              </div>
              <button
                aria-label={t("Fermer")}
                className="dialog-close"
                type="button"
                onClick={() => setModalitiesOpen(false)}
              >{t("×")}</button>
            </header>
            <div className="registration-dialog-body modalities-body">
              <button type="button" className="workflow-text-action" onClick={openMyData}><ArrowLeft size={14} />My data</button>
              {imageWorkflow("modalities")}
              <div className="workflow-reference"><span>{t("Image de référence")}</span><strong>{registrationState.fileName ?? t("Aucune image importée")}</strong></div>
              <div className="modality-task-panel">
              <ModalityAlignment />
              {registrationState.viewerManifest?.mask_available === false && <label className="import-image-type"><span>Data type</span>
                <select value={modalityCreatesMask ? "brain-mask" : "image"} disabled={imageWorkBusy} onChange={(event) => setModalityCreatesMask(event.currentTarget.value === "brain-mask")}>
                  <option value="image">Additional image</option><option value="brain-mask">T2-weighted anatomy (create brain mask)</option>
                </select></label>}
              <section className="modality-import-panel" aria-label={t("Modalité à importer")}>
                {!modalityCreatesMask && <label className="modality-name-field">
                  <span>{t("Nom de la modalité")}</span>
                  <input
                    type="text"
                    maxLength={80}
                    placeholder={t("Ex. T2 map, ADC, FA")}
                    value={modalityName}
                    disabled={modalityState.status === "uploading"}
                    onChange={(event) => setModalityName(event.currentTarget.value)}
                  />
                </label>}
                <label className="registration-file-picker">
                  <input
                    type="file"
                    aria-label={t("Fichier de modalité NIfTI")}
                    accept=".nii,.nii.gz,application/gzip"
                    disabled={modalityState.status === "uploading"}
                    onClick={(event) => { event.currentTarget.value = ""; }}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0] ?? null;
                      setModalityFile(file);
                      if (file && !modalityName.trim()) {
                        setModalityName(file.name.replace(/\.nii(?:\.gz)?$/i, ""));
                      }
                    }}
                  />
                  <small>{t("Fichier NIfTI")}</small>
                  <span>{modalityFile ? t("Changer de fichier") : t("Choisir un fichier")}</span>
                </label>
                <button
                  type="button"
                  className="modality-import-button"
                  disabled={!registrationState.hasViewerAssets || !modalityFile || (!modalityCreatesMask && !modalityName.trim()) || imageWorkBusy}
                  onClick={() => void importModality()}
                >
                  {modalityState.status === "uploading" ? t("Validation en cours") : modalityCreatesMask ? "Create brain mask" : t("Importer")}
                </button>
              </section>
              {modalityFile && <p className="modality-selected-file">{modalityFile.name}</p>}
              </div>
              <WorkflowStatus status={modalityState.status}
                onStop={() => void stopAllTasks()} stopping={stoppingTasks}
                progress={modalityUploadProgress ?? modalityState.progress}
                title={modalityState.status === "uploading" ? t("Traitement en cours")
                  : modalityState.status === "failed" ? t("Opération sur la modalité interrompue")
                    : modalityState.modalities.length > 0 ? t(`${modalityState.modalities.length} modalité${modalityState.modalities.length > 1 ? "s" : ""} disponible${modalityState.modalities.length > 1 ? "s" : ""}`)
                      : t("Aucune modalité complémentaire")}
                message={modalityState.message} />
              {modalityState.modalities.length > 0 && <div className="modality-list">
                {modalityState.modalities.map((modality) => (
                  <article className="modality-row" key={modality.id}>
                    <div className="modality-row-heading">
                      <div>
                        <strong>{modality.name}</strong>
                        <span>{modality.sourceFile}</span>
                      </div>
                      <span className={`modality-geometry is-${modality.geometryStatus}`}
                        title={modality.geometryStatus === "registered" ? t("Transformation de la RARE de session appliquée vers la référence") : modality.geometryStatus === "compatible" ? t("Grille identique à l'image de référence") : t("Grille adaptée à l'image de référence, sans recalage anatomique supplémentaire")}>
                        {modality.geometryStatus === "registered" ? t("Recalée") : modality.geometryStatus === "compatible"
                          ? t("Grille compatible")
                          : t("Rééchantillonnée")}
                      </span>
                    </div>
                    <dl>
                      <div><dt>{t("Dimensions")}</dt><dd>{modality.shape.join(t(" × "))}</dd></div>
                      <div>
                        <dt>{t("Espacement")}</dt>
                        <dd>{modality.spacingMm.map((value) => value.toFixed(3)).join(t(" × "))} {t("mm")}</dd>
                      </div>
                      <div>
                        <dt>{t("Valeurs")}</dt>
                        <dd>{modality.valueRange.map((value) => value.toPrecision(4)).join(" – ")}</dd>
                      </div>
                    </dl>
                    <div className="modality-row-actions">
                      <button type="button" className="modality-show" onClick={() => {
                        setActiveModalityId(modality.id);
                        setViewerSource("subject");
                        setModalitiesOpen(false);
                      }}>{viewerSource === "subject" && activeModalityId === modality.id ? t("Affichée") : t("Afficher")}</button>
                    <button
                      type="button"
                      className="modality-delete"
                      onClick={() => {
                        if (window.confirm(t(`Supprimer la modalité « ${modality.name} » ?`))) {
                          void deleteModality(modality.id);
                        }
                      }}
                    >{t("Supprimer")}</button>
                    </div>
                  </article>
                ))}
              </div>}
            </div>
            <footer className="registration-dialog-actions">
              <button type="button" onClick={() => setModalitiesOpen(false)}>{t("Fermer")}</button>
            </footer>
          </section>
        </div>
      )}
      {regionExportOpen && (
        <div className="registration-overlay" role="presentation">
          <section
            aria-labelledby="region-export-title"
            aria-modal="true"
            className="registration-dialog region-export-dialog"
            role="dialog"
          >
            <header className="registration-dialog-header">
              <div>
                <p className="panel-kicker">{t("Données quantitatives")}</p>
                <h2 id="region-export-title">{t("Exporter les valeurs")}</h2>
              </div>
              <button
                aria-label={t("Fermer")}
                className="dialog-close"
                type="button"
                onClick={() => setRegionExportOpen(false)}
              >{t("×")}</button>
            </header>
            <div className="registration-dialog-body region-export-body">
              <div className="region-export-toolbar">
                <label>
                  <span className="visually-hidden">{t("Rechercher une région")}</span>
                  <input
                    type="search"
                    placeholder={t("Nom, acronyme ou identifiant")}
                    value={regionExportSearch}
                    onChange={(event) => setRegionExportSearch(event.currentTarget.value)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setRegionExportIds(new Set(exportableRegions.map((region) => region.id)))}
                >{t("Tout sélectionner")}</button>
                <button type="button" onClick={() => setRegionExportIds(new Set())}>{t("Aucun")}</button>
              </div>
              <div className="region-export-count">
                <strong>{t(`${regionExportIds.size} ${regionExportIds.size === 1 ? "région sélectionnée" : "régions sélectionnées"}`)}</strong>
                {zeroPolicyControl}
                <span>{t("Modalité :")} {activeModality?.name ?? t("indisponible")}</span>
              </div>
              <div className="region-export-list" ref={regionExportListRef}>
                {filteredExportRegions.map((structure) => (
                  <label key={structure.id}>
                    <input
                      type="checkbox"
                      name="region-export-id"
                      value={structure.id}
                      checked={regionExportIds.has(structure.id)}
                      onChange={() => setRegionExportIds((current) => {
                        const next = new Set(current);
                        if (next.has(structure.id)) next.delete(structure.id);
                        else next.add(structure.id);
                        return next;
                      })}
                    />
                    <span className="color-swatch" style={{ backgroundColor: structure.color }} />
                    <strong>{structure.acronym}</strong>
                    <span>{structure.name}</span>
                    <small>{structure.id}</small>
                  </label>
                ))}
                {filteredExportRegions.length === 0 && (
                  <p className="region-search-empty">{t("Aucune région trouvée")}</p>
                )}
              </div>
              {regionExportError && (
                <p className="registration-message is-error">{t(regionExportError)}</p>
              )}
            </div>
            <footer className="registration-dialog-actions">
              <button type="button" onClick={() => setRegionExportOpen(false)}>{t("Annuler")}</button>
              <button
                type="button"
                className="is-primary"
                disabled={regionExportIds.size === 0 || regionExportPending}
                onClick={() => void exportRegionValues()}
              >
                {regionExportPending ? t("Création du CSV") : t("Exporter le CSV")}
              </button>
            </footer>
          </section>
        </div>
      )}
      {connectivityOpen && (
        <div className="registration-overlay" role="presentation">
          <section
            aria-labelledby="connectivity-title"
            aria-modal="true"
            className="registration-dialog connectivity-dialog"
            role="dialog"
          >
            <header className="registration-dialog-header">
              <div>
                <p className="panel-kicker">{t("Allen Mouse Connectivity Atlas")}</p>
                <h2 id="connectivity-title">{t("Charger une expérience")}</h2>
              </div>
              <button
                aria-label={t("Fermer")}
                className="dialog-close"
                type="button"
                onClick={() => setConnectivityOpen(false)}
              >{t("×")}</button>
            </header>
            <div className="registration-dialog-body">
              {registrationState.hasViewerAssets && <>
                {imageWorkflow("connectivity")}
                <div className="workflow-reference"><span>{t("Image cible")}</span><strong>{registrationState.fileName}</strong></div>
                {!subjectAnnotationsAvailable && <div className="workflow-prerequisite">
                  <span>{t("Projection sur l'image : recalage Allen requis")}</span>
                  <button type="button" onClick={() => openImageTask("atlas")}>{t("Régions Allen")}</button>
                </div>}
              </>}
              <div className="registration-dataset">
                <div>
                  <strong>
                    {connectivityState.experimentId
                      ? t(`Expérience ${connectivityState.experimentId}`)
                      : t("Projection Allen")}
                  </strong>
                  <span>Projection density and injection site · 25 µm · 3D 50 µm</span>
                </div>
              </div>
              <div className="connectivity-load-modes" role="tablist" aria-label={t("Méthode de sélection")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={connectivityLoadMode === "region"}
                  className={connectivityLoadMode === "region" ? "is-active" : ""}
                  onClick={() => {
                    setConnectivityLoadMode("region");
                    setConnectivityState((current) => current.status === "failed"
                      && current.message === "Saisissez un identifiant d'expérience Allen valide"
                      ? {
                          ...current,
                          status: current.hasViewerAssets ? "completed" : "idle",
                          message: current.hasViewerAssets
                            ? `Expérience Allen ${current.experimentId} prête`
                            : "Recherchez ou sélectionnez une expérience Allen",
                        }
                      : current);
                  }}
                >{t("Par région")}</button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={connectivityLoadMode === "id"}
                  className={connectivityLoadMode === "id" ? "is-active" : ""}
                  onClick={() => setConnectivityLoadMode("id")}
                >{t("Par identifiant")}</button>
              </div>
              {connectivityLoadMode === "region" ? (
                <div className="connectivity-search-panel" role="tabpanel">
                  <form
                    className="connectivity-search-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void searchConnectivityExperiments();
                    }}
                  >
                    <label htmlFor="connectivity-region-query">{t("Région d'injection")}</label>
                    <div>
                      <input
                        id="connectivity-region-query"
                        type="search"
                        value={connectivityRegionQuery}
                        disabled={connectivitySearchStatus === "loading" || connectivityState.status === "running"}
                        placeholder={t("Ex. VISp, Isocortex ou 315")}
                        onChange={(event) => setConnectivityRegionQuery(event.currentTarget.value)}
                      />
                      <button
                        type="submit"
                        disabled={connectivitySearchStatus === "loading" || connectivityState.status === "running"}
                      >
                        {connectivitySearchStatus === "loading" ? t("Recherche") : t("Rechercher")}
                      </button>
                    </div>
                  </form>
                  <p
                    className={`connectivity-search-message${connectivitySearchStatus === "failed" ? " is-error" : ""}`}
                    aria-live="polite"
                  >
                    {t(connectivitySearchMessage)}
                  </p>
                  {connectivitySearchResults.length > 0 && (
                    <div className="connectivity-search-results">
                      {connectivitySearchResults.map((experiment) => (
                        <article className="connectivity-experiment-row" key={experiment.id}>
                          <span
                            className="connectivity-experiment-swatch"
                            style={{ backgroundColor: experiment.primaryStructure.color ? `#${experiment.primaryStructure.color}` : undefined }}
                            aria-hidden="true"
                          />
                          <div className="connectivity-experiment-main">
                            <strong>
                              {experiment.primaryStructure.acronym || t("Région Allen")}
                              <span>#{experiment.id}</span>
                            </strong>
                            <span>{experiment.primaryStructure.name || t("Région principale non renseignée")}</span>
                            <small>
                              {experiment.transgenicLine || experiment.strain || t("Expérience standard")}
                              {experiment.sex ? ` · ${experiment.sex}` : ""}
                              {experiment.injectionVolumeMm3 !== null
                                ? t(` · ${experiment.injectionVolumeMm3.toFixed(3)} mm³`)
                                : ""}
                            </small>
                          </div>
                          <button
                            type="button"
                            disabled={connectivityState.status === "running"}
                            onClick={() => void startConnectivity(experiment.id, experiment)}
                          >{t("Charger")}</button>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <label className="connectivity-form" role="tabpanel">
                  <span>{t("Identifiant de l’expérience Allen")}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={connectivityExperimentId}
                    disabled={connectivityState.status === "running"}
                    onChange={(event) => setConnectivityExperimentId(event.currentTarget.value)}
                  />
                  <small>{t("Exemple proposé par M2M : 100140756")}</small>
                </label>
              )}
              <WorkflowStatus status={connectivityState.status}
                onStop={() => void stopAllTasks()} stopping={stoppingTasks}
                progress={connectivityState.progress}
                title={connectivityState.status === "running" ? t("Préparation de l'expérience Allen")
                  : connectivityState.status === "failed" ? t("Chargement de l'expérience interrompu")
                    : connectivityState.hasViewerAssets ? t("Carte disponible dans l'atlas Allen") : t("Aucune expérience chargée")}
                message={connectivityState.message} logs={connectivityState.logTail} />
              {connectivityState.nativeStatus !== "idle" && <WorkflowStatus status={connectivityState.nativeStatus}
                onStop={() => void stopAllTasks()} stopping={stoppingTasks}
                progress={connectivityState.nativeProgress}
                title={connectivityState.nativeStatus === "running" ? t("Projection dans l'image personnelle en cours")
                  : connectivityState.nativeStatus === "failed" ? t("Projection dans l'image interrompue")
                    : t("Carte disponible dans l'image personnelle")}
                message={connectivityState.nativeMessage} logs={connectivityState.nativeLogTail} />}
            </div>
            <footer className="registration-dialog-actions">
              <button
                type="button"
                onClick={exploreExperiments}
                data-tour="explore-injections"
              >{t("Explorer les injections en 3D")}</button>
              {connectivityState.hasViewerAssets && (
                <button
                  type="button"
                  onClick={() => {
                    setConnectivityVisible(true);
                    setViewerSource("allen");
                    setConnectivityOpen(false);
                  }}
                >{t("Voir dans Allen")}</button>
              )}
              {connectivityState.hasViewerAssets && subjectAnnotationsAvailable && (
                <button
                  className="is-primary"
                  type="button"
                  disabled={imageWorkBusy || connectivityState.status === "running"}
                  onClick={() => {
                    if (connectivityState.hasNativeViewerAssets) {
                      setExperimentExplorerEnabled(false);
                      setViewerSource("subject");
                      setConnectivityVisible(true);
                      setConnectivityOpen(false);
                    } else void startNativeConnectivity();
                  }}
                >
                  {connectivityState.nativeStatus === "running"
                    ? t("Projection en cours")
                    : connectivityState.hasNativeViewerAssets
                      ? t("Voir dans mon image")
                      : t("Projeter sur l'image")}
                </button>
              )}
              {connectivityState.hasNativeViewerAssets && subjectAnnotationsAvailable && <button type="button"
                disabled={imageWorkBusy || connectivityState.status === "running"}
                onClick={() => {
                  if (window.confirm(t("Recalculer la projection de cette expérience dans l'image personnelle ?"))) void startNativeConnectivity();
                }}>{t("Recalculer la projection")}</button>}
              <button type="button" onClick={() => setConnectivityOpen(false)}>
                {connectivityState.nativeStatus === "running" || connectivityState.status === "running" ? t("Continuer en arrière-plan") : t("Fermer")}
              </button>
              {connectivityLoadMode === "id" && (
                <button
                  className="is-primary"
                  type="button"
                  disabled={connectivityState.status === "running"}
                  onClick={() => void startConnectivity()}
                >
                  {connectivityState.status === "running" ? t("Chargement en cours") : t("Charger")}
                </button>
              )}
            </footer>
          </section>
        </div>
      )}
      {dissectionActive && dissectionSeries ? <Suspense fallback={<p role="status">Loading surface viewer…</p>}>
        <DissectionViewer key={`${dissectionSeries.id}:${dissectionSeries.revision}`} series={dissectionSeries} initialStage={dissectionEpochs.current[dissectionSeries.id] ?? (dissectionSeries.reference ? undefined : dissectionInitialStage)} cameraViews={cameraViews} resetRevision={cameraResetRevision}
          onEpochChange={(stage) => { dissectionEpochs.current[dissectionSeries.id] = stage; }}
          specimenControls={<label className="dissection-specimen-choice">Specimen<select aria-label="Dissection specimen" value={dissectionSeries.id} disabled={imageWorkBusy || serverTasksRunning}
            onChange={(event) => setDissectionSpecimenId(event.currentTarget.value)}>{dissectionSpecimens.map((series) => <option key={series.id} value={series.id}>{series.name ?? series.id}</option>)}</select></label>}
          busy={imageWorkBusy} closureColor={dissectionClosureColor} onClosureColor={setDissectionClosureColor}
          onPrepareClosure={async () => {
            const epochs = dissectionSeries.stages.map((stage) => dissectionSeries.reference ? { stage: stage.stage } : { stage: stage.stage, imported: stage.model_url.startsWith("/api/dissection/imported/") });
            const response = await fetch("/api/dissection/import/closure", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ epochs, ...(dissectionSeries.reference ? { specimen: dissectionSeries.id } : {}) }) });
            const result = await response.json() as { message?: string };
            if (!response.ok) throw new Error(result.message || "Could not prepare visual closure.");
            setDataImportKind("dissection"); setRegistrationOpen(true);
          }}
          onCenter={() => setCameraResetRevision((current) => current + 1)} collapsed={sidebarCollapsed} onCollapse={() => setSidebarCollapsed((current) => !current)} />
      </Suspense> : viewerSource === "subject" && registrationState.viewerManifest?.native
        ? <Suspense fallback={<p role="status">Loading image…</p>}>
          <NativeViewer key={`${registrationState.finishedAt}:${registrationState.viewerManifest.native.fa?.version ?? ""}`} manifest={registrationState.viewerManifest}
            connectivityControls={subjectAnnotationsAvailable ? renderSliceToolbar(true) : undefined}
            connectivityVisible={connectivityVisible && connectivityState.hasNativeViewerAssets}
            onConnectivityVisibleChange={connectivityState.hasNativeViewerAssets ? setConnectivityVisible : undefined}
            connectivity={subjectAnnotationsAvailable && connectivityVisible && connectivityState.hasNativeViewerAssets ? {
              manifest: connectivityState.nativeViewerManifest, opacity: connectivityOpacity, threshold: connectivityThreshold,
              projectionUrl: projectionVisible ? nativeConnectivityVolumeUrl("projection", connectivityState.finishedAt, connectivityState.experimentId, connectivityState.nativeFinishedAt) : undefined,
              injectionUrl: injectionVisible ? nativeConnectivityVolumeUrl("injection", connectivityState.finishedAt, connectivityState.experimentId, connectivityState.nativeFinishedAt) : undefined,
            } : undefined}
            cameraViews={cameraViews} cameraResetRevision={cameraResetRevision} workspaceResetRevision={sceneResetKey}
            onCenterCamera={() => setCameraResetRevision((current) => current + 1)}
            annotationsVisible={showImportedAnnotations} onAnnotationsVisibleChange={setShowImportedAnnotations}
            sidebarCollapsed={sidebarCollapsed} onSidebarCollapsedChange={setSidebarCollapsed}
            envelopeOpacity={brainOpacity} onEnvelopeOpacityChange={setBrainOpacity}
            slice3DMode={slice3DMode} onSlice3DModeChange={setSlice3DMode}
            clipDirection={clipDirection} onClipDirectionChange={setClipDirection}
            plane={activePlane} onPlaneChange={changeActivePlane} indexes={sliceIndexes}
            onIndexChange={(value) => setSliceIndexes((current) => ({ ...current, [activePlane]: value }))}
            regionSidebar={regionSidebar} selections={selectedRegions}
            previewRegionId={hoveredDetailedRegionId ?? sceneHoveredRegionId}
            onHoverRegion={hoverNativeRegion} onSelectRegion={selectNativeRegion}
            onInspectRegion={setTooltipRegionId}
            wholeBrainVisible={wholeBrainVisible} isolatedRegions={isolationSnapshot?.isolatedRegions ?? null}
            persistentRegionIds={regionVisibilityMode ? [...REGIONS.filter((region) => visibility[region.id]).map((region) => region.id), ...scenePersistentDetailedRegions.map((region) => region.id)] : []}
            structures={detailedAnnotations?.structures ?? []}
            availableRegionIds={allenRegistrationState.nativeRegionIds}
            onHemispheresReady={setNativeHemispheresReady} previewHemisphere={hoveredHemisphere} bilateralSelection={bilateralSelection}
            registrationRevision={allenRegistrationState.hasNativeAssets ? allenRegistrationState.finishedAt ?? "" : ""}
            revision={registrationState.finishedAt ?? ""} rgbRevision={nativeRgbRevision} tractRevision={nativeTractRevision} name={registrationState.fileName ?? "Native image"} />
        </Suspense>
        : <Workspace resetRevision={sceneResetKey}>
        <section
          className={`viewer${sidebarCollapsed ? " is-sidebar-collapsed" : ""}${activeRegion ? " is-hovering" : ""}`}
          aria-label={t("Vue 3D des regions anatomiques Allen")}
        >
          <aside className="viewer-sidebar" aria-label={t("Réglages de la vue 3D")}>
            <ViewerSidebarHeader collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed((value) => !value)}
              onCenter={() => setCameraResetRevision((current) => current + 1)} />
            {!sidebarCollapsed && (
              <div className="viewer-sidebar-content">
                <ViewerDisplayControls mode={slice3DMode}
                  brainAvailable={viewerSource !== "subject" || importedManifest?.mask_available !== false}
                  onModeChange={(mode) => { setHoveredRegionId(null); setSlice3DMode(mode); }}
                  direction={clipDirection} onDirectionChange={(direction) => { setHoveredRegionId(null); setClipDirection(direction); }}
                  sideLabels={{ negative: retainedSideLabel(activePlane, "negative", viewerSource), positive: retainedSideLabel(activePlane, "positive", viewerSource) }}
                  opacity={brainOpacity} onOpacityChange={setBrainOpacity}
                  opacityVisible={experimentExplorerActive || connectivityVisible || slice3DMode === "clip" || hasRegionSelection} />
                {viewerSource === "subject" && !subjectAnnotationsAvailable && <section className="subject-next-action">
                  <strong>{importedManifest?.mask_available === false ? "Brain mask" : t("Régions Allen")}</strong>
                  <span>{allenRegistrationState.status === "running" ? t("Recalage en cours")
                    : importedManifest?.mask_available === false ? "Not available" : allenRegistrationState.status === "failed" ? t("Recalage interrompu") : t("Non calculées")}</span>
                  <button type="button" onClick={() => {
                    if (importedManifest?.mask_available === false) { setModalityCreatesMask(true); openImageTask("modalities"); }
                    else openImageTask("atlas");
                  }}>
                    {importedManifest?.mask_available === false ? "Add T2 anatomical image" : allenRegistrationState.status === "running" ? t("Suivre le recalage") : t("Gérer le recalage")}
                  </button>
                </section>}
                {regionSidebar}
              </div>
            )}
          </aside>
          <div className={`viewer-content${viewerSource === "subject" && activeModality && measuredRegionId !== null ? " has-measurements" : ""}`}>
            <div className="viewer-stage" onPointerLeave={() => {
              setTooltipRegionId(null);
              setHoveredExperiment(null);
            }}>
            {experimentExplorerActive && (
              <ExperimentExplorerPanel
                count={visibleExperiments.length}
                total={experimentCatalogue.length}
                loading={experimentCatalogueLoading}
                error={experimentCatalogueError}
                filtered={experimentFilterRegion}
                regionName={selectedDetailedRegion?.name ?? selectedRegion?.name ?? null}
                selected={selectedExperiment}
                busy={connectivityState.status === "running" || connectivityState.nativeStatus === "running"}
                onFilter={(filtered) => {
                  setExperimentFilterRegion(filtered);
                  if (!filtered) {
                    setSelectedExperiment(null);
                    setHoveredExperiment(null);
                    setConnectivityVisible(false);
                    setConnectivityPinnedInspection(null);
                    setConnectivityHoverInspection(null);
                  }
                }}
                onClose={() => {
                  setExperimentExplorerEnabled(false);
                  setHoveredExperiment(null);
                }}
                onRetry={() => setExperimentCatalogueRetry((value) => value + 1)}
                onLoad={() => {
                  if (!selectedExperiment) return;
                  setExperimentExplorerEnabled(false);
                  setHoveredExperiment(null);
                  setConnectivityOpen(true);
                  void startConnectivity(selectedExperiment.id, selectedExperiment);
                }}
              />
            )}
            {sceneReady ? (
            <Suspense
              fallback={
                <div className="scene-loading" role="status">{t("Chargement de la vue 3D")}</div>
              }
            >
              <AtlasScene
                cameraResetRevision={cameraResetRevision}
                cameraViews={cameraViews}
                key={sceneResetKey}
                experimentExplorerActive={experimentExplorerActive}
                experiments={visibleExperiments}
                hoveredExperimentId={hoveredExperiment?.id ?? null}
                selectedExperimentId={selectedExperiment?.id ?? null}
                onHoverExperiment={setHoveredExperiment}
                onSelectExperiment={setSelectedExperiment}
                activePlane={activePlane}
                annotationRevision={allenRegistrationState.finishedAt}
                baseOpacity={
                  slice3DMode === "clip" ||
                  hasRegionSelection ||
                  experimentExplorerActive ||
                  connectivityVisible
                    ? brainOpacity
                    : 1
                }
                clipDirection={clipDirection}
                connectivityInjectionCenter={
                  connectivityVisible && injectionVisible
                    ? viewerSource === "allen" && connectivityState.hasViewerAssets
                      ? connectivityState.viewerManifest?.injection_marker?.center_mm
                      : viewerSource === "subject" && connectivityState.hasNativeViewerAssets
                        ? connectivityState.nativeViewerManifest?.injection_marker?.center_mm
                        : undefined
                    : undefined
                }
                connectivityInjectionRadius={
                  (viewerSource === "subject"
                    ? connectivityState.nativeViewerManifest?.injection_marker?.radius_mm
                    : connectivityState.viewerManifest?.injection_marker?.radius_mm) ?? 0.2
                }
                connectivityInjectionUrl={
                  connectivityVisible && injectionVisible
                    ? viewerSource === "allen" && connectivityState.hasViewerAssets
                      ? connectivityVolumeUrl("injection", connectivityState.finishedAt, connectivityState.experimentId)
                      : viewerSource === "subject" && connectivityState.hasNativeViewerAssets
                        ? nativeConnectivityVolumeUrl("injection", connectivityState.finishedAt, connectivityState.experimentId, connectivityState.nativeFinishedAt)
                        : undefined
                    : undefined
                }
                connectivityOpacity={connectivityOpacity}
                connectivitySliceProjectionSrc={connectivitySliceProjectionSrc}
                connectivitySliceInjectionSrc={connectivitySliceInjectionSrc}
                sliceAnnotationOutlineSrc={sliceAnnotationOutlineSrc}
                sliceRegionColorsVisible={viewerSource !== "allen" || showAllenRegionColors}
                connectivityProjectionUrl={
                  connectivityVisible && projectionVisible
                    ? viewerSource === "allen" && connectivityState.hasViewerAssets
                      ? connectivityVolumeUrl("projection", connectivityState.finishedAt, connectivityState.experimentId)
                      : viewerSource === "subject" && connectivityState.hasNativeViewerAssets
                        ? nativeConnectivityVolumeUrl("projection", connectivityState.finishedAt, connectivityState.experimentId, connectivityState.nativeFinishedAt)
                        : undefined
                    : undefined
                }
                connectivityThreshold={connectivityThreshold}
                connectivityVolumeCenter={
                  viewerSource === "subject" ? SUBJECT_VOLUME_CENTER_MM : ATLAS_VOLUME_CENTER_MM
                }
                connectivityVolumeSpacingMm={
                  viewerSource === "subject"
                    ? connectivityState.nativeViewerManifest?.volume_spacing_mm
                      ?? DEFAULT_SUBJECT_VOLUME_SPACING_MM
                    : (connectivityState.viewerManifest?.volume_resolution_um ?? 100) / 1000
                }
                connectivityVolumeShape={
                  viewerSource === "subject"
                    ? connectivityState.nativeViewerManifest?.volume_shape
                    : connectivityState.viewerManifest?.volume_shape
                }
                detailedRegion={
                  (
                    viewerSource === "allen"
                      ? activeDetailedRegion?.meshAvailable
                      : subjectAnnotationsAvailable &&
                        nativeSceneDetailedRegion !== null &&
                        allenRegistrationState.nativeRegionIds.includes(nativeSceneDetailedRegion.id)
                  ) ? (viewerSource === "allen" ? activeDetailedRegion : nativeSceneDetailedRegion) : null
                }
                persistentDetailedRegions={scenePersistentDetailedRegions}
                selectedDetailedRegions={selectedDetailedStructures.filter((structure) => viewerSource === "allen"
                  ? structure.meshAvailable : subjectAnnotationsAvailable && allenRegistrationState.nativeRegionIds.includes(structure.id))}
                selectedMajorRegionIds={selectedMajorRegionIds}
                regionSelections={selectedRegions}
                hoverHemisphere={viewerSource === "allen" && !bilateralSelection ? hoveredHemisphere : "both"}
                hoverPreviewId={hoveredDetailedRegionId ?? sceneHoveredRegionId}
                isolatedRegionSelections={isolationSnapshot?.isolatedRegions}
                hoveredRegionId={sceneHoveredRegionId}
                importedManifest={viewerSource === "subject" ? importedManifest : null}
                isolatedRegionId={isolatedRegionId}
                onHoverRegion={hoverRegionFromViewer}
                onHoverDetailedRegion={hoverMajorRegionFromNativeScene}
                onInspectRegion={inspectSceneRegion}
                onInspectSliceRegion={setTooltipRegionId}
                onSelectSliceRegion={selectDetailedRegion}
                sliceDetailedMaskSrc={viewerSource === "allen" ? detailedAnnotationMaskUrl(activePlane, sliceIndex, sliceResolution)
                  : subjectAnnotationsAvailable ? subjectAllenDetailedMaskUrl(activePlane, sliceIndex, allenRegistrationState.finishedAt) : undefined}
                sliceMaskValueToRegionId={detailedMaskValueToRegionId}
                onSelectRegion={selectRegion}
                onSelectDetailedRegion={selectMajorRegionFromNativeScene}
                selectedRegionId={selectedRegionId}
                selectionLocked={hasRegionSelection}
                source={viewerSource}
                subjectRevision={registrationState.finishedAt}
                subjectRegionsAvailable={subjectAnnotationsAvailable}
                slice3DMode={slice3DMode}
                sliceIndex={sliceIndex}
                sliceResolution={sliceResolution}
                visibility={visibility}
                wholeBrainVisible={wholeBrainVisible}
              />
            </Suspense>
            ) : (
              <div className="scene-loading" role="status">{t("Chargement de la vue 3D")}</div>
            )}
            </div>
            {viewerSource === "subject" && activeModality && measuredRegionId !== null && (
              <section className="region-measurements-panel" aria-live="polite">
                <header>
                  <div>
                    <p>{t("Mesures régionales")}</p>
                    <h2>{regionStatistics?.region_name ?? detailRegion?.name ?? t("Région Allen")}</h2>
                  </div>
                  <span>{activeModality.name}</span>
                  {zeroPolicyControl}
                </header>
                {regionStatisticsPending && (
                  <div className="region-measurements-status">{t("Calcul en cours")}</div>
                )}
                {regionStatisticsError && (
                  <div className="region-measurements-status is-error">{t(regionStatisticsError)}</div>
                )}
                {regionStatistics && (
                  <>
                    <dl className="region-measurements-grid">
                      <div><dt>{t("Voxels mesurés")}</dt><dd>{regionStatistics.valid_voxels}</dd></div>
                      <div><dt>Sampled volume</dt><dd title={regionStatistics.sampled_volume_mm3 === null ? "Unknown NIfTI spatial units" : undefined}>
                        {regionStatistics.sampled_volume_mm3 === null ? "n/a" : `${formatValue(regionStatistics.sampled_volume_mm3)} mm³`}
                      </dd></div>
                      <div><dt>{t("Moyenne")}</dt><dd>{regionStatistics.statistics ? formatValue(regionStatistics.statistics.mean) : "n/a"}</dd></div>
                      <div><dt>{t("Médiane")}</dt><dd>{regionStatistics.statistics ? formatValue(regionStatistics.statistics.median) : "n/a"}</dd></div>
                      <div><dt>{t("Écart-type")}</dt><dd>{regionStatistics.statistics ? formatValue(regionStatistics.statistics.std) : "n/a"}</dd></div>
                      <div><dt>{t("Minimum")}</dt><dd>{regionStatistics.statistics ? formatValue(regionStatistics.statistics.min) : "n/a"}</dd></div>
                      <div><dt>{t("Maximum")}</dt><dd>{regionStatistics.statistics ? formatValue(regionStatistics.statistics.max) : "n/a"}</dd></div>
                      <div><dt>{t("Percentile 5")}</dt><dd>{regionStatistics.statistics ? formatValue(regionStatistics.statistics.p05) : "n/a"}</dd></div>
                      <div><dt>{t("Percentile 95")}</dt><dd>{regionStatistics.statistics ? formatValue(regionStatistics.statistics.p95) : "n/a"}</dd></div>
                    </dl>
                    <p className="region-measurements-note">
                      {regionStatistics.excluded_voxels} {regionStatistics.zero_policy === "included"
                        ? "non-finite voxels excluded · subregions included"
                        : t("voxels nuls ou non finis exclus · sous-régions incluses")}</p>
                  </>
                )}
              </section>
            )}
          </div>
        </section>
        <section className="slice-view" aria-label={t(activeSlice.title)}>
          <header className="panel-header">
            <div>
              <p className="panel-kicker">
                {viewerSource === "subject"
                  ? t(`${registrationQC ? t("Image importée") : activeModality?.name ?? t("Image importée")} · espace natif · ${Math.round(activeSliceSpacingMm * 1000)} µm`)
                  : t("Reference et annotations")}
              </p>
              <h2>{t(activeSlice.title)}</h2>
            </div>
            {viewerSource === "subject" && subjectAnnotationsAvailable && (
              <button type="button" data-tour="check-registration" className={`comparison-toggle${registrationQC ? " is-active" : ""}`}
                aria-pressed={registrationQC} onClick={() => setRegistrationQC((value) => !value)}>
                {t(registrationQC ? "Fermer la vérification" : "Vérifier le recalage")}
              </button>
            )}
            {viewerSource === "subject" && !registrationQC && modalityState.modalities.length > 0 && (
              <label className="slice-volume-selector" data-tour={activeModality ? "scalar-volume" : undefined}>
                <span>{t("Volume")}</span>
                <select
                  value={activeModalityId ?? "rare"}
                  title={activeModalityId
                    ? modalityState.modalities.find((modality) => modality.id === activeModalityId)?.name
                    : registrationState.fileName ? `${registrationState.fileName} (reference)` : "Reference"}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setActiveModalityId(value === "rare" ? null : value);
                  }}
                >
                  <option value="rare">{registrationState.fileName ? `${registrationState.fileName} (reference)` : "Reference"}</option>
                  {modalityState.modalities.map((modality) => (
                    <option value={modality.id} key={modality.id}>{modality.name}</option>
                  ))}
                </select>
              </label>
            )}
            <div className="slice-position">
              <span className="slice-index">{t("Index")} {sliceIndex} / {activeSliceCount - 1}
              </span>
              <span className="slice-coordinate">
                {(sliceIndex * activeSliceSpacingMm).toFixed(2)} {t("mm")}</span>
            </div>
          </header>
          {renderSliceToolbar()}
          <SliceComparison
            referenceName={registrationState.fileName}
            orientation={viewerSource === "allen" ? activePlane : undefined}
            zoomEnabled
            viewerSource={viewerSource}
            qcEnabled={viewerSource === "subject" && registrationQC && subjectAnnotationsAvailable}
            qcRevision={allenRegistrationState.finishedAt}
            enabled={false}
            modalities={modalityState.modalities}
            activeId={activeModalityId}
            revision={registrationState.finishedAt}
            className={`slice-image-wrap${activeRegion ? " is-hovering" : ""}`}
            onWheel={handleSliceWheel}
          >
            <InteractiveSlice
              hemisphereAware={viewerSource === "allen"}
              hoverHemisphere={viewerSource === "allen" && !bilateralSelection ? hoveredHemisphere : "both"}
              selectedHighlights={selectedSliceHighlights}
              annotationOutlineSrc={sliceAnnotationOutlineSrc}
              annotationsEnabled={sliceAnnotationsEnabled}
              annotationsVisible={viewerSource === "allen"
                ? showAllenRegionColors
                : subjectAnnotationsAvailable && showImportedAnnotations}
              connectivityInspectionEnabled={viewerSource === "allen" && connectivityVisible}
              connectivityProjectionSrc={connectivitySliceProjectionSrc}
              connectivityInjectionSrc={connectivitySliceInjectionSrc}
              connectivityOpacity={connectivityOpacity}
              connectivityThreshold={connectivityThreshold}
              detailedHighlight={hoveredDetailedRegion
                ? {
                    color: hoveredDetailedRegion.color,
                    maskValue: hoveredDetailedRegion.maskValue,
                  }
                : null}
              detailedMaskSrc={
                viewerSource === "allen" && detailedAnnotations
                  ? detailedAnnotationMaskUrl(activePlane, sliceIndex, sliceResolution)
                  : viewerSource === "subject" && subjectAnnotationsAvailable && detailedAnnotations
                    ? subjectAllenDetailedMaskUrl(activePlane, sliceIndex, allenRegistrationState.finishedAt)
                  : undefined
              }
              detailedMaskValueToRegionId={detailedMaskValueToRegionId}
              hoveredRegionId={
                viewerSource === "allen" && !showAllenRegionColors ? null : sceneHoveredRegionId
              }
              imageSrc={
                viewerSource === "subject"
                  ? activeModality
                    ? modalitySliceUrl(activeModality.id, activePlane, sliceIndex, showBrainOnly)
                    : showBrainOnly
                      ? subjectSlice3DUrl(activePlane, sliceIndex, registrationState.finishedAt)
                      : subjectSliceUrl(activePlane, sliceIndex, registrationState.finishedAt)
                  : undefined
              }
              imageResolutionMicrometers={viewerSource === "subject"
                ? Math.round(activeSliceSpacingMm * 1000)
                : undefined}
              modalityBrainOnly={showBrainOnly}
              modalityInverted={modalityInverted}
              modalityPalette={modalityPalette}
              modalityVisible={activeModalitySlice !== null}
              modalitySliceData={activeModalitySlice}
              modalityWindow={modalityWindow}
              index={sliceIndex}
              maskOutlineSrc={
                viewerSource === "subject" && showImportedMask
                  ? subjectMaskOutlineUrl(activePlane, sliceIndex, registrationState.finishedAt)
                  : undefined
              }
              maskSrc={
                viewerSource === "subject" && subjectAnnotationsAvailable
                  ? subjectAllenMaskUrl(activePlane, sliceIndex, allenRegistrationState.finishedAt)
                  : undefined
              }
              onHoverRegion={hoverRegionFromViewer}
              onInspectRegion={setTooltipRegionId}
              onHoverDetailedRegion={hoverDetailedRegion}
              onConnectivityInspect={inspectConnectivity}
              onConnectivityPin={pinConnectivityInspection}
              onSelectRegion={selectRegion}
              onSelectDetailedRegion={selectDetailedRegion}
              plane={activePlane}
              regionColorsVisible={viewerSource !== "allen" || showAllenRegionColors}
              resolution={sliceResolution}
            />
          </SliceComparison>
          <div className="slice-controls">
            {viewerSource === "allen" && connectivityVisible && connectivityState.hasViewerAssets && (
              <ConnectivityReadout
                inspection={activeConnectivityInspection}
                threshold={connectivityThreshold}
                pinned={connectivityPinnedInspection !== null}
                region={inspectedConnectivityRegion}
                onClear={clearConnectivityInspection}
              />
            )}
            <div className="slice-control-heading">
              <label htmlFor="slice-position">{t(`Position ${activeSlice.label.toLowerCase()}`)}</label>
              <output htmlFor="slice-position">{sliceIndex}</output>
            </div>
            <input
              id="slice-position"
              type="range"
              className="viewer-range"
              style={{ "--range-progress": `${activeSliceCount > 1 ? sliceIndex / (activeSliceCount - 1) * 100 : 0}%` } as CSSProperties}
              aria-valuetext={t(`Coupe ${sliceIndex} sur ${activeSliceCount - 1}`)}
              disabled={activeSliceCount <= 1}
              min="0"
              max={activeSliceCount - 1}
              step="1"
              value={sliceIndex}
              onInput={(event) => {
                const nextIndex = Number(event.currentTarget.value);
                scheduleSliderIndex(nextIndex);
              }}
            />
            <div className="slice-range-limits" aria-hidden="true"><span>0</span><span>{activeSliceCount - 1}</span></div>
          </div>
        </section>
      </Workspace>}
      {!dissectionActive && <RegionTooltip
        name={hoveredExperiment
          ? `Experiment #${hoveredExperiment.id} / ${hoveredExperiment.primaryStructure.name || hoveredExperiment.primaryStructure.acronym}`
          : tooltipRegion?.name ?? null}
        acronym={hoveredExperiment ? undefined : tooltipRegion?.acronym}
      />}
    </main>
  );
}
