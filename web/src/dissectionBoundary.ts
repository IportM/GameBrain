import type { DissectionStage } from "./dissectionData";

export type BoundaryCandidate = { id: number; closed_loop: boolean; segments: number; positions: number[] };
export type BoundaryReport = { stage: string; candidates: BoundaryCandidate[] };
export type ClosureSurface = { candidate_id: number; positions: number[]; indices: number[] };
export type VisualClosure = { stage: string; surfaces: ClosureSurface[] };

export function visibleBoundaryCandidates(candidates: BoundaryCandidate[], index: number) {
  return index === -1 ? candidates : candidates[index] ? [candidates[index]] : [];
}

export function readVisualClosure(value: unknown, stage: DissectionStage): VisualClosure {
  const report = value as Record<string, unknown> | null;
  if (!report || report.version !== 1 || report.kind !== "visual-closure" || report.display_only !== true
    || report.stage !== stage.stage || report.model_bytes !== (stage.closure_model_bytes ?? stage.bytes) || report.texture_sha256 !== stage.texture_sha256) throw new Error("Visual closure does not match this model.");
  if (!Array.isArray(report.surfaces) || !report.surfaces.length || report.surfaces.length > 64) throw new Error("Invalid closure surfaces.");
  let vertices = 0, indices = 0;
  const ids = new Set<number>();
  for (const surface of report.surfaces) {
    if (!surface || !Number.isInteger(surface.candidate_id) || surface.candidate_id < 1 || ids.has(surface.candidate_id)
      || !Array.isArray(surface.positions) || surface.positions.length < 9 || surface.positions.length % 3
      || surface.positions.some((v: unknown) => typeof v !== "number" || !Number.isFinite(v))
      || !Array.isArray(surface.indices) || !surface.indices.length || surface.indices.length % 3
      || surface.indices.some((v: unknown) => typeof v !== "number" || !Number.isInteger(v) || v < 0 || v >= surface.positions.length / 3)) throw new Error("Invalid closure geometry.");
    vertices += surface.positions.length / 3; indices += surface.indices.length;
    if (vertices > 200_000 || indices > 1_200_000) throw new Error("Closure exceeds the inspection limit.");
    ids.add(surface.candidate_id);
  }
  return report as unknown as VisualClosure;
}

export function readBoundaryReport(value: unknown, stage: DissectionStage): BoundaryReport {
  const report = value as Record<string, unknown> | null;
  if (!report || report.version !== 1 || report.filled !== false || report.stage !== stage.stage || report.model_bytes !== (stage.boundary_model_bytes ?? stage.bytes) || report.texture_sha256 !== stage.texture_sha256) {
    throw new Error("Boundary report does not match this model. Run the boundary inspection again.");
  }
  if (!Array.isArray(report.candidates) || report.candidates.length > 64) throw new Error("Invalid boundary candidates.");
  let total = 0;
  const ids = new Set<number>();
  for (const candidate of report.candidates) {
    if (!candidate || !Number.isInteger(candidate.id) || candidate.id < 1 || ids.has(candidate.id)
      || typeof candidate.closed_loop !== "boolean" || !Number.isInteger(candidate.segments) || candidate.segments < 1
      || !Array.isArray(candidate.positions) || candidate.positions.length !== candidate.segments * 6
      || candidate.positions.some((position: unknown) => typeof position !== "number" || !Number.isFinite(position))) throw new Error("Invalid boundary contour.");
    total += candidate.segments;
    if (total > 200_000) throw new Error("Boundary report exceeds the inspection limit.");
    ids.add(candidate.id);
  }
  return report as unknown as BoundaryReport;
}
