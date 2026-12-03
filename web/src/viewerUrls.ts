import { nearestAllenSliceIndex, type SlicePlane, type SliceResolution } from "./atlas";
import type { ConnectivityManifest, ConnectivityState } from "./data";
import { scopedSpaceAsset } from "./nativeSpaceContext";

function paddedSliceIndex(index: number) {
  return index.toString().padStart(3, "0");
}

function revisionQuery(revision: string | null) {
  return encodeURIComponent(revision ?? "current");
}

export function subjectSliceUrl(plane: SlicePlane, index: number, revision: string | null) {
  const paddedIndex = paddedSliceIndex(index);
  return scopedSpaceAsset(`/api/import/viewer/slices/${plane}/${plane}-${paddedIndex}.webp?v=${revisionQuery(revision)}`);
}

export function modalitySliceUrl(
  modalityId: string,
  plane: SlicePlane,
  index: number,
  masked = false,
) {
  const paddedIndex = paddedSliceIndex(index);
  const folder = masked ? "slices-masked" : "slices";
  return scopedSpaceAsset(`/api/modalities/${encodeURIComponent(modalityId)}/${folder}/${plane}/${plane}-${paddedIndex}.webp`);
}

export function subjectSlice3DUrl(plane: SlicePlane, index: number, revision: string | null) {
  const paddedIndex = paddedSliceIndex(index);
  return scopedSpaceAsset(`/api/import/viewer/slices-3d/${plane}/${plane}-${paddedIndex}.webp?v=${revisionQuery(revision)}`);
}

export function subjectMaskOutlineUrl(plane: SlicePlane, index: number, revision: string | null) {
  const paddedIndex = paddedSliceIndex(index);
  return scopedSpaceAsset(`/api/import/viewer/mask-outline/${plane}/${plane}-${paddedIndex}.webp?v=${revisionQuery(revision)}`);
}

export function subjectAllenMaskUrl(plane: SlicePlane, index: number, revision: string | null) {
  const paddedIndex = paddedSliceIndex(index);
  return scopedSpaceAsset(`/api/allen-registration/viewer/masks/${plane}/${plane}-${paddedIndex}.png?v=${revisionQuery(revision)}`);
}

export function subjectAllenOutlineUrl(
  plane: SlicePlane,
  index: number,
  revision: string | null,
) {
  const paddedIndex = paddedSliceIndex(index);
  return scopedSpaceAsset(`/api/allen-registration/viewer/outlines/${plane}/${plane}-${paddedIndex}.webp?v=${revisionQuery(revision)}`);
}

export function subjectAllenDetailedMaskUrl(
  plane: SlicePlane,
  index: number,
  revision: string | null,
) {
  const paddedIndex = paddedSliceIndex(index);
  return scopedSpaceAsset(`/api/allen-registration/viewer/detailed-masks/${plane}/${plane}-${paddedIndex}.png?v=${revisionQuery(revision)}`);
}

export function subjectAllenDetailedOutlineUrl(
  plane: SlicePlane,
  index: number,
  revision: string | null,
) {
  const paddedIndex = paddedSliceIndex(index);
  return scopedSpaceAsset(`/api/allen-registration/viewer/detailed-outlines/${plane}/${plane}-${paddedIndex}.webp?v=${revisionQuery(revision)}`);
}

export function subjectAllenRegionUrl(regionId: number, revision: string | null) {
  return scopedSpaceAsset(`/api/allen-registration/viewer/regions/${regionId}.glb?v=${revisionQuery(revision)}`);
}

export function subjectAllenDetailedRegionUrl(regionId: number, revision: string | null) {
  return scopedSpaceAsset(`/api/allen-registration/viewer/detailed-regions/${regionId}.glb?v=${revisionQuery(revision)}`);
}

export function nativeRegionMeshUrl(regionId: number, revision: string, hemisphere: "left" | "right" | "both" = "both") {
  const suffix = hemisphere === "both" ? "" : `-${hemisphere}`;
  return scopedSpaceAsset(`/api/allen-registration/viewer/detailed-regions/${regionId}${suffix}.glb?v=${revisionQuery(revision)}`);
}

export function connectivityOverlayUrl(
  layer: "projection" | "injection",
  plane: SlicePlane,
  atlasIndex: number,
  atlasResolution: SliceResolution,
  manifest: ConnectivityManifest,
  revision: string | null,
) {
  const connectivityIndex = nearestAllenSliceIndex(
    atlasIndex * atlasResolution, manifest.resolution_um, manifest.slice_counts[plane],
  );
  const paddedIndex = paddedSliceIndex(connectivityIndex);
  const extension = manifest.overlay_format === "png" ? "png" : "webp";
  return `/api/connectivity/viewer/overlays/${layer}/${plane}/${plane}-${paddedIndex}.${extension}?experiment=${manifest.experiment_id}&v=${revisionQuery(revision)}`;
}

export function connectivityVolumeUrl(
  layer: "projection" | "injection",
  revision: string | null,
  experimentId: number | null,
) {
  return `/api/connectivity/viewer/volumes/${layer}.bin?experiment=${experimentId}&v=${revisionQuery(revision)}`;
}

export function nativeConnectivityOverlayUrl(
  layer: "projection" | "injection",
  plane: SlicePlane,
  index: number,
  revision: string | null,
  experimentId: number | null,
  nativeRevision: string | null,
  manifest?: Pick<NonNullable<ConnectivityState["nativeViewerManifest"]>, "overlay_format" | "overlay_orientation"> | null,
) {
  const paddedIndex = paddedSliceIndex(index);
  const extension = manifest?.overlay_format ?? "webp";
  // A client-only fragment distinguishes legacy pixels in the decoded-slice cache.
  const orientation = plane === "sagittal" && !manifest?.overlay_orientation ? "#flip-x" : "";
  return scopedSpaceAsset(`/api/connectivity/native-viewer/overlays/${layer}/${plane}/${plane}-${paddedIndex}.${extension}?experiment=${experimentId}&v=${revisionQuery(revision)}&native=${revisionQuery(nativeRevision)}${orientation}`);
}

export function nativeConnectivityVolumeUrl(
  layer: "projection" | "injection",
  revision: string | null,
  experimentId: number | null,
  nativeRevision: string | null,
) {
  return scopedSpaceAsset(`/api/connectivity/native-viewer/volumes/${layer}.bin?experiment=${experimentId}&v=${revisionQuery(revision)}&native=${revisionQuery(nativeRevision)}`);
}
