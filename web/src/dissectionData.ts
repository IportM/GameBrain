export type DissectionAsset = {
  stage: string; name: string; source_file: string; triangles: number; vertices: number;
  bounds: [[number, number, number], [number, number, number]];
  texture_size: [number, number]; texture_sha256: string; bytes: number; model_url: string;
  obj?: { model_url: string; material_url: string; texture_url: string; bytes: number };
};
export type DissectionStage = DissectionAsset & {
  preview?: DissectionAsset; boundary_url?: string; closure_url?: string;
  closure_model_bytes?: number;
  boundary_model_bytes?: number;
  visual_closure?: { status: "prepared" | "partial" | "none" | "failed"; closed: number };
};
export type DissectionSeries = { id: string; revision: string; stages: DissectionStage[];
  name?: string; reference?: boolean; hemisphere?: "right" | "left";
  attribution?: { label: string; url: string; license: string; licenseUrl: string };
};

export function dissectionFrame(stages: Pick<DissectionStage, "bounds">[]) {
  if (!stages.length) throw new Error("No dissection stages available.");
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const { bounds } of stages) {
    if (bounds.length !== 2 || bounds.some((edge) => edge.length !== 3 || edge.some((v) => !Number.isFinite(v)))) throw new Error("Invalid dissection bounds.");
    for (let axis = 0; axis < 3; axis++) {
      if (bounds[0][axis] > bounds[1][axis]) throw new Error("Invalid dissection bounds.");
      low[axis] = Math.min(low[axis], bounds[0][axis]);
      high[axis] = Math.max(high[axis], bounds[1][axis]);
    }
  }
  const extent = Math.max(...low.map((v, i) => high[i] - v));
  if (extent <= 0) throw new Error("Empty dissection bounds.");
  return { center: low.map((v, i) => (v + high[i]) / 2) as [number, number, number], extent };
}

export function estimatedDissectionBytes(stage: DissectionStage) {
  // Geometry attributes + indices + RGBA texture with mipmaps; not a total browser RAM measurement.
  return stage.vertices * 32 + stage.triangles * 12 + Math.ceil(stage.texture_size[0] * stage.texture_size[1] * 4 * 4 / 3);
}
