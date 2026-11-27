export type ConnectivityLayer = "projection" | "injection";

// Invert the display transforms in prepare_connectivity_experiment.py.
// Include preprocessing floors; texture quantization/interpolation makes this approximate.
export function thresholdDensityPercent(threshold: number, layer: ConnectivityLayer): number {
  const strength = Math.min(1, Math.max(0, threshold));
  return layer === "projection"
    ? Math.max(0.01, Math.expm1(strength * Math.log1p(1000)) / 10)
    : Math.max(1, strength * strength * 100);
}

const densityFormat = new Intl.NumberFormat("en-GB", { maximumSignificantDigits: 3 });
const sampleFormat = new Intl.NumberFormat("en-GB", { maximumSignificantDigits: 2 });

export function sampleDensityLabel(strength: number | null, layer: ConnectivityLayer, threshold: number): string {
  if (strength === null) return "Off";
  if (strength === 0) return "No signal";
  if (strength < threshold) return "Below min.";
  return `~${sampleFormat.format(thresholdDensityPercent(strength, layer))}%`;
}

export function thresholdDensityLabel(threshold: number, projection: boolean, injection: boolean): string {
  const layers: ConnectivityLayer[] = [];
  if (projection || !injection) layers.push("projection");
  if (injection) layers.push("injection");
  return layers.map((layer) => `${layer === "projection" ? "P" : "I"} ${densityFormat.format(thresholdDensityPercent(threshold, layer))}%`).join(" / ");
}

export function thresholdDensityDescription(threshold: number, projection: boolean, injection: boolean): string {
  return `Approximate minimum Allen density: ${thresholdDensityLabel(threshold, projection, injection)
    .replace("P ", "Projections ").replace("I ", "Injection ")}`;
}
