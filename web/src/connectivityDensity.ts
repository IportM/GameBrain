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
