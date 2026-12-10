import { createReadStream, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { BRADIPHO_TRACT_COLLECTIONS, bundlePreviewWithinSource, validDissectionBundle } from "../src/dissectionTractography";
import { bradiphoSpecimen, type BradiphoSpecimenId } from "../src/bradiphoSpecimens";

function bundleAt(root: string, collection: string, bundle: string, specimen: BradiphoSpecimenId) {
  const folder = resolve(root, "Bradipho/prepared", bradiphoSpecimen(specimen)!.folder, "tractography", collection, bundle);
  const manifest = resolve(folder, "manifest.json");
  if (statSync(manifest).size > 16_384) throw new Error("Oversized manifest");
  const value = JSON.parse(readFileSync(manifest, "utf8"));
  if (!validDissectionBundle(value) || value.specimen !== specimen || value.collection !== collection || value.bundle !== bundle
    || statSync(resolve(folder, "model.glb")).size !== value.bytes) throw new Error("Incomplete bundle");
  if (value.preview) {
    try { if (!bundlePreviewWithinSource(value) || statSync(resolve(folder, "preview.glb")).size !== value.preview.bytes) delete value.preview; }
    catch { delete value.preview; }
  }
  return { folder, value };
}
export function serveBradiphoTractography(request: IncomingMessage, response: ServerResponse, root: string) {
  const path = request.url?.split("?")[0] ?? "";
  const route = path.match(/^\/api\/dissection\/reference\/(bradipho-0[12])\/tractography(?=\/|$)/);
  if (!route) return false;
  const specimen = route[1] as BradiphoSpecimenId, prefix = route[0];
  response.setHeader("Cache-Control", "no-store");
  const json = (value: unknown, status = 200) => { response.statusCode = status; response.setHeader("Content-Type", "application/json; charset=utf-8"); response.end(JSON.stringify(value)); };
  if (request.method !== "GET") { json({ message: "Read-only bundle assets." }, 405); return true; }
  if (path === prefix) {
    const bundles = [];
    for (const collection of BRADIPHO_TRACT_COLLECTIONS) {
      let names: string[] = [];
      try { names = readdirSync(resolve(root, "Bradipho/prepared", bradiphoSpecimen(specimen)!.folder, "tractography", collection)); } catch { /* Not prepared. */ }
      for (const name of names.sort()) {
        if (!/^[A-Za-z0-9_-]+$/.test(name)) continue;
        try {
          const { value } = bundleAt(root, collection, name, specimen);
          bundles.push({ ...value, model_url: `${prefix}/${collection}/${name}/model.glb?v=${value.source_sha256}`,
            ...(value.preview ? { preview: { ...value.preview, model_url: `${prefix}/${collection}/${name}/preview.glb?v=${value.source_sha256}:${value.preview.target_triangles}:${value.preview.bytes}:${value.preview.algorithm_version ?? 1}` } } : {}) });
        } catch { /* Do not advertise incomplete bundles. */ }
      }
    }
    json({ bundles }); return true;
  }
  const match = path.slice(prefix.length).match(/^\/(AG|HCP842|SCIL|SLS)\/([A-Za-z0-9_-]+)\/(model|preview)\.glb$/);
  if (!match) { json({ message: "Bundle unavailable." }, 404); return true; }
  try {
    const { folder, value } = bundleAt(root, match[1], match[2], specimen);
    if (match[3] === "preview" && !value.preview) throw new Error("No preview available");
    response.setHeader("Content-Type", "model/gltf-binary"); response.setHeader("Content-Length", match[3] === "preview" ? value.preview!.bytes : value.bytes);
    const stream = createReadStream(resolve(folder, `${match[3]}.glb`));
    stream.on("error", () => response.destroy()); response.once("close", () => stream.destroy()); stream.pipe(response);
  } catch { json({ message: "Bundle is missing or incomplete. Prepare tractography first." }, 404); }
  return true;
}
