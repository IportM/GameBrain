import type { SlicePlane } from "./atlas";
import type { TaskProgress } from "./taskProgress";

export type RegistrationStatus = "idle" | "uploading" | "running" | "completed" | "failed";

export type AllenRegistrationState = {
  progress?: TaskProgress | null;
  status: "idle" | "running" | "completed" | "failed";
  startedAt: string | null;
  finishedAt: string | null;
  message: string;
  logTail: string[];
  hasNativeAssets: boolean;
  nativeRegionIds: number[];
};

export type ConnectivityManifest = {
  overlay_format?: "png" | "webp";
  experiment_id: number;
  resolution_um: number;
  shape: [number, number, number];
  slice_counts: Record<SlicePlane, number>;
  point_cloud_resolution_um?: number;
  volume_resolution_um?: number;
  volume_shape?: [number, number, number];
  injection_marker?: {
    center_mm: [number, number, number];
    radius_mm: number;
  };
};

export type ConnectivitySearchResult = {
  id: number;
  specimenName: string;
  primaryStructure: {
    id: number | null;
    acronym: string;
    name: string;
    color: string;
  };
  injectionStructures: Array<{
    id: number;
    acronym: string;
    name: string;
  }>;
  injectionVolumeMm3: number | null;
  injectionCoordinatesUm: [number, number, number] | null;
  transgenicLine: string;
  sex: string;
  strain: string;
};

export type ConnectivityState = {
  progress?: TaskProgress | null;
  nativeProgress?: TaskProgress | null;
  status: "idle" | "running" | "completed" | "failed";
  startedAt: string | null;
  finishedAt: string | null;
  message: string;
  logTail: string[];
  experimentId: number | null;
  hasViewerAssets: boolean;
  viewerManifest: ConnectivityManifest | null;
  metadata: ConnectivitySearchResult | null;
  nativeStatus: "idle" | "running" | "completed" | "failed";
  nativeFinishedAt: string | null;
  nativeMessage: string;
  nativeLogTail: string[];
  hasNativeViewerAssets: boolean;
  nativeViewerManifest: {
    overlay_format?: "png" | "webp";
    overlay_orientation?: "native-slice" | "native-ras";
    voxel_layout?: "ras-native-v1";
    volume_affine_mm?: number[][];
    experiment_id: number;
    slice_counts: Record<SlicePlane, number>;
    volume_shape?: [number, number, number];
    volume_spacing_mm?: [number, number, number];
    injection_marker?: { center_mm: [number, number, number]; radius_mm: number };
  } | null;
};

export type ConnectivitySearchResponse = {
  message: string;
  results: ConnectivitySearchResult[];
  total: number;
};

export type DownloadedConnectivityExperiment = {
  id: number;
  finishedAt: string;
  metadata: ConnectivitySearchResult | null;
  nativeAvailable: boolean;
};

export type ImportedPlane = {
  spacing_mm: number;
  width_mm: number;
  height_mm: number;
};

export type ImportedManifest = {
  mask_available?: boolean;
  mask_assets?: string;
  mask_source?: string;
  reference_kind?: "image" | "anatomical";
  import_mode?: "native";
  native?: {
    image_kind?: "scalar" | "rgb";
    fa?: { version: string; source_file: string; path: string; reference_path: string; window: [number, number]; range: [number, number] };
    shape: [number, number, number];
    affine_mm: number[][];
    source_shape: number[];
    source_affine: number[][];
    source_units: string;
    assumed_mm: boolean;
    spacing_mm: [number, number, number];
    window: [number, number];
    range: [number, number];
  };
  shape: [number, number, number];
  spacing_mm: [number, number, number];
  size_mm: [number, number, number];
  slice_counts: Record<SlicePlane, number>;
  planes: Record<SlicePlane, ImportedPlane>;
};

export type RegistrationState = {
  spaceId?: string | null;
  progress?: TaskProgress | null;
  status: RegistrationStatus;
  startedAt: string | null;
  finishedAt: string | null;
  message: string;
  logTail: string[];
  hasViewerAssets: boolean;
  fileName: string | null;
  viewerManifest: ImportedManifest | null;
};

export type ModalityRecord = {
  id: string;
  name: string;
  sourceFile: string;
  geometryStatus: "compatible" | "resampled" | "registered";
  shape: [number, number, number];
  spacingMm: [number, number, number];
  sourceShape: [number, number, number];
  sourceSpacingMm: [number, number, number];
  finiteVoxels: number;
  nonzeroVoxels: number;
  valueRange: [number, number];
  percentiles: [number, number];
  sliceCounts: Record<SlicePlane, number>;
  volumeShape: [number, number, number];
};

export type ModalityState = {
  progress?: TaskProgress | null;
  status: "idle" | "uploading" | "completed" | "failed";
  message: string;
  modalities: ModalityRecord[];
};

export const INITIAL_MODALITY_STATE: ModalityState = {
  status: "idle",
  message: "Importez une modalité NIfTI 3D",
  modalities: [],
};

export const INITIAL_REGISTRATION_STATE: RegistrationState = {
  status: "idle",
  startedAt: null,
  finishedAt: null,
  message: "Sélectionnez une image NIfTI",
  logTail: [],
  hasViewerAssets: false,
  fileName: null,
  viewerManifest: null,
};

export const INITIAL_ALLEN_REGISTRATION_STATE: AllenRegistrationState = {
  status: "idle",
  startedAt: null,
  finishedAt: null,
  message: "Le recalage Allen n'a pas encore été lancé",
  logTail: [],
  hasNativeAssets: false,
  nativeRegionIds: [],
};

export const INITIAL_CONNECTIVITY_STATE: ConnectivityState = {
  status: "idle",
  startedAt: null,
  finishedAt: null,
  message: "Saisissez un identifiant d'expérience Allen",
  logTail: [],
  experimentId: null,
  hasViewerAssets: false,
  viewerManifest: null,
  metadata: null,
  nativeStatus: "idle",
  nativeFinishedAt: null,
  nativeMessage: "Projetez la carte dans l'image importée",
  nativeLogTail: [],
  hasNativeViewerAssets: false,
  nativeViewerManifest: null,
};

export async function readImportResponse(response: Response): Promise<RegistrationState> {
  const body = await response.text();
  if (!body) {
    throw new Error("Le serveur local d'import ne répond pas. Rechargez la page puis réessayez.");
  }
  try {
    return JSON.parse(body) as RegistrationState;
  } catch {
    throw new Error("La réponse du serveur d'import est invalide. Rechargez la page puis réessayez.");
  }
}

export async function readModalityResponse(response: Response): Promise<ModalityState> {
  const body = await response.text();
  if (!body) throw new Error("Le serveur de modalités ne répond pas");
  try {
    return JSON.parse(body) as ModalityState;
  } catch {
    throw new Error("La réponse du serveur de modalités est invalide");
  }
}

export async function readAllenRegistrationResponse(
  response: Response,
): Promise<AllenRegistrationState> {
  const body = await response.text();
  if (!body) {
    throw new Error("Le serveur local de recalage ne répond pas");
  }
  try {
    const parsed = JSON.parse(body) as Partial<AllenRegistrationState>;
    return {
      ...INITIAL_ALLEN_REGISTRATION_STATE,
      ...parsed,
      nativeRegionIds: parsed.nativeRegionIds ?? [],
    };
  } catch {
    throw new Error("La réponse du serveur de recalage est invalide");
  }
}

export async function readConnectivityResponse(response: Response): Promise<ConnectivityState> {
  const body = await response.text();
  if (!body) {
    throw new Error("Le serveur de connectivité ne répond pas");
  }
  try {
    const parsed = JSON.parse(body) as Partial<ConnectivityState>;
    return {
      ...INITIAL_CONNECTIVITY_STATE,
      ...parsed,
      nativeLogTail: parsed.nativeLogTail ?? [],
    };
  } catch {
    throw new Error("La réponse du serveur de connectivité est invalide");
  }
}
