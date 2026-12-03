import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dissectionFrame, type DissectionStage } from "../src/dissectionData";
import { importedDissectionRoot } from "./dissectionImport";
import { dissectionSource, dissectionObjPreview } from "./dissectionSources";

const stagePattern = /^\d{2}[a-z]?$/;
const folderFor = (stage: string) => stage === "01" ? "pilot" : `stages/${stage}`;

function completeSeries(imported: DissectionStage[], prepared: DissectionStage[]) {
  if (!imported.length) return prepared;
  // Only complete the known specimen/reference series, not unrelated user uploads.
  const identity = (stage: DissectionStage) => typeof stage.source_file === "string"
    && /^.+_epo-\d{2}[a-z]?_.+\.obj$/i.test(stage.source_file)
    ? stage.source_file.replace(/_epo-\d{2}[a-z]?_/i, "_epo-*_") : null;
  const key = identity(imported[0]);
  if (!key || imported.some((stage) => identity(stage) !== key)) return imported;
  const stages = new Map(prepared.filter((stage) => identity(stage) === key).map((stage) => [stage.stage, stage]));
  for (const stage of imported) {
    const original = stages.get(stage.stage);
    // UV seam deduplication can change GLB byte size without changing the source-space
    // cosmetic cap. Keep its original provenance instead of weakening report validation.
    const compatibleSource = original
      && original.source_file === stage.source_file && original.triangles > 0 && original.triangles === stage.triangles
      && Boolean(original.texture_sha256) && original.texture_sha256 === stage.texture_sha256
      && JSON.stringify(original.bounds) === JSON.stringify(stage.bounds);
    stages.set(stage.stage, compatibleSource ? { ...stage,
      ...(!stage.closure_url && original.closure_url ? { closure_url: original.closure_url, closure_model_bytes: original.bytes } : {}),
      ...(!stage.boundary_url && original.boundary_url ? { boundary_url: original.boundary_url, boundary_model_bytes: original.bytes } : {}),
    } : stage);
  }
  return [...stages.values()].sort((a, b) => a.stage.localeCompare(b.stage));
}

function stagesAt(root: string, imported = false) {
  const prepared = imported ? importedDissectionRoot(root) : resolve(root, "Mesh/prepared");
  const base = imported ? "/api/dissection/imported/stages" : "/api/dissection/stages";
  let ids = ["01"];
  try { ids = ids.concat(readdirSync(resolve(prepared, "stages")).filter((id) => stagePattern.test(id) && id !== "01")); } catch { /* No prepared series yet. */ }
  return ids.sort().flatMap((stage) => {
    try {
      const directory = resolve(prepared, folderFor(stage));
      const metadata = JSON.parse(readFileSync(resolve(directory, "manifest.json"), "utf8"));
      if (metadata.version !== 2 || metadata.stage !== stage || statSync(resolve(directory, "model.glb")).size !== metadata.bytes) return [];
      dissectionFrame([metadata]);
      let preview;
      try {
        const candidate = JSON.parse(readFileSync(resolve(directory, "preview/manifest.json"), "utf8"));
        if (candidate.version === 2 && candidate.quality === "preview" && candidate.stage === stage && statSync(resolve(directory, "preview/model.glb")).size === candidate.bytes) {
          dissectionFrame([candidate]);
          const objPreview = dissectionObjPreview(resolve(directory, "preview"), candidate);
          const obj = objPreview ? { model_url: `${base}/${stage}/preview.obj`, material_url: `${base}/${stage}/preview.mtl`, texture_url: `${base}/${stage}/preview-texture`, bytes: objPreview.bytes } : undefined;
          preview = { ...candidate, obj, model_url: `${base}/${stage}/preview.glb` };
        }
      } catch { /* Full quality remains available without a preview. */ }
      const boundary_url = existsSync(resolve(directory, "boundary.json")) ? `${base}/${stage}/boundary.json` : undefined;
      const closure_url = existsSync(resolve(directory, "closure.json")) ? `${base}/${stage}/closure.json` : undefined;
      const source = dissectionSource(root, metadata, imported);
      const obj = source ? { model_url: `${base}/${stage}/source.obj`, material_url: `${base}/${stage}/source.mtl`, texture_url: `${base}/${stage}/source-texture`, bytes: source.bytes } : undefined;
      return [{ ...metadata, obj, preview, boundary_url, closure_url, model_url: `${base}/${stage}/model.glb` } as DissectionStage];
    } catch { return []; }
  });
}

export function serveDissection(request: IncomingMessage, response: ServerResponse, projectRoot: string) {
  const path = request.url?.split("?")[0];
  const match = path?.match(/^\/api\/dissection\/(imported\/)?stages\/(\d{2}[a-z]?)\/(model\.glb|preview\.glb|preview\.obj|preview\.mtl|preview-texture|boundary\.json|closure\.json|source\.obj|source\.mtl|source-texture)$/);
  const stage = match?.[2];
  if (request.method !== "GET" || (path !== "/api/dissection/stages" && !stage && path !== "/api/dissection/pilot" && path !== "/api/dissection/pilot/model.glb")) return false;
  const prepared = match?.[1] ? importedDissectionRoot(projectRoot) : resolve(projectRoot, "Mesh/prepared");
  const previewAsset = match?.[3]?.startsWith("preview");
  const directory = resolve(prepared, stage ? folderFor(stage) : "pilot", previewAsset ? "preview" : ".");
  response.setHeader("Cache-Control", "no-store");
  if (path === "/api/dissection/stages") {
    const userStages = stagesAt(projectRoot, true);
    const stages = completeSeries(userStages, stagesAt(projectRoot));
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    const revision = stages.map((entry) => `${entry.stage}:${entry.model_url}:${entry.bytes}:${entry.texture_sha256}:${entry.preview?.texture_sha256 ?? ""}:${entry.preview?.obj?.bytes ?? ""}:${entry.closure_url ?? ""}:${entry.closure_model_bytes ?? ""}:${entry.boundary_url ?? ""}:${entry.boundary_model_bytes ?? ""}`).join("|");
    response.end(JSON.stringify({ series: stages.length ? { id: userStages.length ? "imported-dissection" : "sub-20-dissection", revision, stages } : null }));
    return true;
  }
  if (path === "/api/dissection/pilot") {
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      const manifest = JSON.parse(readFileSync(resolve(directory, "manifest.json"), "utf8"));
      response.end(JSON.stringify({ pilot: existsSync(resolve(directory, "model.glb")) ? manifest : null }));
    } catch { response.end(JSON.stringify({ pilot: null })); }
    return true;
  }
  try {
    const report = match?.[3] === "boundary.json" || match?.[3] === "closure.json";
    const sourceAsset = match?.[3]?.startsWith("source");
    const previewObj = previewAsset && match?.[3] !== "preview.glb";
    const source = sourceAsset ? dissectionSource(projectRoot, JSON.parse(readFileSync(resolve(directory, "manifest.json"), "utf8")), Boolean(match?.[1]))
      : previewObj ? dissectionObjPreview(directory, JSON.parse(readFileSync(resolve(directory, "manifest.json"), "utf8"))) : null;
    if ((sourceAsset || previewObj) && !source) throw new Error("OBJ bundle unavailable");
    const file = source ? source.files[match![3].endsWith(".obj") ? "obj" : match![3].endsWith(".mtl") ? "mtl" : "texture"] : resolve(directory, report ? match![3] : "model.glb");
    response.setHeader("Content-Type", source ? "application/octet-stream" : report ? "application/json; charset=utf-8" : "model/gltf-binary");
    response.setHeader("Content-Length", statSync(file).size);
    const stream = createReadStream(file);
    stream.on("error", () => response.destroy());
    response.once("close", () => stream.destroy());
    stream.pipe(response);
  } catch { response.statusCode = 404; response.end("Prepared dissection unavailable."); }
  return true;
}
