import { Plane, Vector3 } from "three";
import { ATLAS_VOLUME_CENTER_MM } from "./atlas";
import { atlasMLHemisphere, type Hemisphere } from "./regionSelection";

export function atlasPointHemisphere(z: number): Hemisphere {
  return atlasMLHemisphere(-z, ATLAS_VOLUME_CENTER_MM[2]);
}

// Keep the same Allen ML convention for picking and clipping.
export function atlasHemispherePlane(hemisphere: Hemisphere): Plane[] {
  if (hemisphere === "both") return [];
  const sign = hemisphere === "right" ? -1 : 1;
  return [new Plane(new Vector3(0, 0, sign), sign * ATLAS_VOLUME_CENTER_MM[2])];
}
