import { ALLEN_ML_SIDES, type SlicePlane } from "./atlas";

export type Hemisphere = "both" | "left" | "right";
export type SelectedRegion = { id: number; detailed: boolean; hemisphere?: Hemisphere };

export function regionSelectionKey(region: SelectedRegion) {
  return `${region.id}:${region.hemisphere ?? "both"}`;
}

export function selectionHemisphere(regions: SelectedRegion[], id: number): Hemisphere {
  const sides = new Set(regions.filter((region) => region.id === id).map((region) => region.hemisphere ?? "both"));
  return sides.has("both") || sides.size !== 1 ? "both" : [...sides][0];
}

export function previewSelectionHemisphere(selected: Hemisphere | null, preview: Hemisphere | null): Hemisphere {
  if (preview === null) return selected ?? "both";
  return selected !== null && selected !== preview ? "both" : preview;
}

// Allen CCF/API: increasing ML runs from left to right (verified against injection records).
export function atlasMLHemisphere(coordinate: number, midline: number): Hemisphere {
  return coordinate < midline ? ALLEN_ML_SIDES.negative : ALLEN_ML_SIDES.positive;
}

export function atlasSliceHemisphere(plane: SlicePlane, horizontal: number, index: number, sagittalCount: number): Hemisphere {
  return atlasMLHemisphere(plane === "sagittal" ? index / sagittalCount : horizontal, 0.5);
}

export function shouldReleaseRegionSelection(event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "isComposing">, editing: boolean, overlayOpen: boolean) {
  return event.key === "Escape" && !event.defaultPrevented && !event.isComposing && !editing && !overlayOpen;
}

export function updateRegionSelection(current: SelectedRegion[], target: SelectedRegion | null, additive = false): SelectedRegion[] {
  if (target === null) return additive ? current : [];
  const key = regionSelectionKey(target);
  const exists = current.some((entry) => regionSelectionKey(entry) === key);
  if (additive) {
    if (exists) return current.filter((entry) => regionSelectionKey(entry) !== key);
    // Both replaces overlapping unilateral entries; a unilateral entry replaces Both.
    const compatible = current.filter((entry) => entry.id !== target.id
      || ((entry.hemisphere ?? "both") !== "both" && (target.hemisphere ?? "both") !== "both"));
    return [...compatible, target];
  }
  return current.length === 1 && exists ? [] : [target];
}
