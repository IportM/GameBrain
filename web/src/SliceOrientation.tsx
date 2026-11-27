import type { SlicePlane } from "./atlas";

// Allen CCF axes are AP/DV/ML, with ML increasing from left to right.
// Verified against hemisphere-tagged injection records; slices are not mirrored.
export const ALLEN_SLICE_ORIENTATION: Record<SlicePlane, { top: string; bottom: string; left: string; right: string }> = {
  coronal: { top: "Superior", bottom: "Inferior", left: "Left", right: "Right" },
  sagittal: { top: "Superior", bottom: "Inferior", left: "Anterior", right: "Posterior" },
  axial: { top: "Anterior", bottom: "Posterior", left: "Left", right: "Right" },
};

export default function SliceOrientation({ plane }: { plane: SlicePlane }) {
  return <div className="slice-orientation" role="group" aria-label="Anatomical orientation">
    {Object.entries(ALLEN_SLICE_ORIENTATION[plane]).map(([edge, label]) =>
      <span className={`slice-orientation-${edge}`} key={edge} title={label} aria-label={label}>{label[0]}</span>)}
  </div>;
}
