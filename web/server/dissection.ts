import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dissectionFrame, type DissectionStage } from "../src/dissectionData";

const stagePattern = /^\d{2}[a-z]?$/;
const folderFor = (stage: string) => stage === "01" ? "pilot" : `stages/${stage}`;

function stagesAt(root: string) {
  let ids = ["01"];
  try { ids = ids.concat(readdirSync(resolve(root, "Mesh/prepared/stages")).filter((id) => stagePattern.test(id) && id !== "01")); } catch { /* No prepared series yet. */ }
  return ids.sort().flatMap((stage) => {
    try {
      const directory = resolve(root, "Mesh", "prepared", folderFor(stage));
      const metadata = JSON.parse(readFileSync(resolve(directory, "manifest.json"), "utf8"));
      if (metadata.version !== 2 || metadata.stage !== stage || statSync(resolve(directory, "model.glb")).size !== metadata.bytes) return [];
      dissectionFrame([metadata]);
      let preview;
      try {
        const candidate = JSON.parse(readFileSync(resolve(directory, "preview/manifest.json"), "utf8"));
        if (candidate.version === 2 && candidate.quality === "preview" && candidate.stage === stage && statSync(resolve(directory, "preview/model.glb")).size === candidate.bytes) {
          dissectionFrame([candidate]);
          preview = { ...candidate, model_url: `/api/dissection/stages/${stage}/preview.glb` };
        }
      } catch { /* Full quality remains available without a preview. */ }
      const boundary_url = existsSync(resolve(directory, "boundary.json")) ? `/api/dissection/stages/${stage}/boundary.json` : undefined;
      const closure_url = existsSync(resolve(directory, "closure.json")) ? `/api/dissection/stages/${stage}/closure.json` : undefined;
      return [{ ...metadata, preview, boundary_url, closure_url, model_url: `/api/dissection/stages/${stage}/model.glb` } as DissectionStage];
    } catch { return []; }
  });
}

export function serveDissection(request: IncomingMessage, response: ServerResponse, projectRoot: string) {
  const path = request.url?.split("?")[0];
  const match = path?.match(/^\/api\/dissection\/stages\/(\d{2}[a-z]?)\/(model\.glb|preview\.glb|boundary\.json|closure\.json)$/);
  const stage = match?.[1];
  if (request.method !== "GET" || (path !== "/api/dissection/stages" && !stage && path !== "/api/dissection/pilot" && path !== "/api/dissection/pilot/model.glb")) return false;
  const directory = resolve(projectRoot, "Mesh", "prepared", stage ? folderFor(stage) : "pilot", match?.[2] === "preview.glb" ? "preview" : ".");
  response.setHeader("Cache-Control", "no-store");
  if (path === "/api/dissection/stages") {
    const stages = stagesAt(projectRoot);
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    const revision = stages.map((entry) => `${entry.stage}:${entry.bytes}:${entry.texture_sha256}:${entry.preview?.texture_sha256 ?? ""}`).join("|");
    response.end(JSON.stringify({ series: stages.length ? { id: "sub-20-dissection", revision, stages } : null }));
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
    const report = match?.[2] === "boundary.json" || match?.[2] === "closure.json";
    const file = resolve(directory, report ? match![2] : "model.glb");
    response.setHeader("Content-Type", report ? "application/json; charset=utf-8" : "model/gltf-binary");
    response.setHeader("Content-Length", statSync(file).size);
    const stream = createReadStream(file);
    stream.on("error", () => response.destroy());
    response.once("close", () => stream.destroy());
    stream.pipe(response);
  } catch { response.statusCode = 404; response.end("Prepared dissection unavailable."); }
  return true;
}
