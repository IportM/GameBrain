import { createReadStream, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { validDissectionAnnotationLayer } from "../src/dissectionAnnotations";
import { bradiphoSpecimen, type BradiphoSpecimenId } from "../src/bradiphoSpecimens";

const atlasPattern = /^(atlas_[a-z-]+|manual_(gyral|AG_bundle|SLS_bundle))$/;
function layerAt(root: string, atlas: string, epoch: string, specimen: BradiphoSpecimenId) {
  const folder = resolve(root, "Bradipho/prepared", bradiphoSpecimen(specimen)!.folder, "annotations", atlas, epoch);
  const path = resolve(folder, "manifest.json");
  if (statSync(path).size > 2_000_000) throw new Error("Oversized annotation manifest");
  const value = JSON.parse(readFileSync(path, "utf8"));
  if (!validDissectionAnnotationLayer(value) || value.specimen !== specimen || value.atlas !== atlas || value.epoch !== epoch || statSync(resolve(folder, "model.glb")).size !== value.bytes) throw new Error("Incomplete annotation layer");
  if (value.surface) {
    const surfaceFolder = resolve(root, "Bradipho/prepared", bradiphoSpecimen(specimen)!.folder, epoch === "01" ? "pilot" : `stages/${epoch}`);
    const source = JSON.parse(readFileSync(resolve(surfaceFolder, "manifest.json"), "utf8"));
    if (source.bytes !== value.surface.source_model_bytes || statSync(resolve(surfaceFolder, "model.glb")).size !== source.bytes || source.source_sha256 !== value.surface.source_file_sha256
      || statSync(resolve(folder, "surface.glb")).size !== value.surface.bytes) throw new Error("Surface colours do not match the photographic mesh");
  }
  return { folder, value };
}

export function serveBradiphoAnnotations(request: IncomingMessage, response: ServerResponse, root: string) {
  const path = request.url?.split("?")[0] ?? "";
  const route = path.match(/^\/api\/dissection\/reference\/(bradipho-0[12])\/annotations(?=\/|$)/);
  if (!route) return false;
  const specimen = route[1] as BradiphoSpecimenId, prefix = route[0];
  response.setHeader("Cache-Control", "no-store");
  const json = (value: unknown, status = 200) => { response.statusCode = status; response.setHeader("Content-Type", "application/json; charset=utf-8"); response.end(JSON.stringify(value)); };
  if (request.method !== "GET") { json({ message: "Read-only annotation assets." }, 405); return true; }
  if (path === prefix) {
    const atlases = [];
    const directory = resolve(root, "Bradipho/prepared", bradiphoSpecimen(specimen)!.folder, "annotations");
    let names: string[] = [];
    try { names = readdirSync(directory).filter((name) => atlasPattern.test(name)).sort(); } catch { /* Not prepared yet. */ }
    for (const id of names) {
      const epochs = []; let name = id;
      let available: string[];
      try { available = readdirSync(resolve(directory, id)).filter((name) => /^\d{2}$/.test(name)).sort(); } catch { continue; }
      for (const epoch of available) {
        try {
          const { value } = layerAt(root, id, epoch, specimen);
          if (typeof value.atlas_name === "string") name = value.atlas_name;
          const revision = `${value.source_sha256 ?? ""}:${value.preparation_version}:${value.sampling?.point_budget ?? 0}:${value.bytes}:${value.surface_source_sha256 ?? ""}:${value.surface?.bytes ?? 0}`;
          epochs.push({ epoch, bytes: value.bytes, revision, model_url: `${prefix}/${id}/${epoch}/model.glb?v=${encodeURIComponent(revision)}`, manifest_url: `${prefix}/${id}/${epoch}/manifest.json?v=${encodeURIComponent(revision)}` });
        } catch { /* Partially prepared epochs are not advertised. */ }
      }
      if (epochs.length) atlases.push({ id, name, epochs });
    }
    json({ atlases }); return true;
  }
  const match = path.slice(prefix.length).match(/^\/([^/]+)\/(\d{2})\/(manifest\.json|model\.glb|surface\.glb)$/);
  if (!match || !atlasPattern.test(match[1])) { json({ message: "Annotation asset unavailable." }, 404); return true; }
  try {
    const { folder, value } = layerAt(root, match[1], match[2], specimen);
    if (match[3] === "manifest.json") json(value);
    else {
      if (match[3] === "surface.glb" && !value.surface) throw new Error("No surface colours prepared");
      response.setHeader("Content-Type", "model/gltf-binary"); response.setHeader("Content-Length", match[3] === "surface.glb" ? value.surface!.bytes : value.bytes);
      const stream = createReadStream(resolve(folder, match[3])); stream.on("error", () => response.destroy()); response.once("close", () => stream.destroy()); stream.pipe(response);
    }
  } catch { json({ message: "Annotation layer is missing or incomplete. Prepare it again." }, 404); }
  return true;
}
