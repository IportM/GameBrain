import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PassThrough } from "node:stream";
import { compiledModule } from "./render-module.mjs";
const { serveBradiphoAnnotations } = await import(compiledModule(new URL("../server/bradiphoAnnotations.ts", import.meta.url)));
const { validDissectionAnnotationLayer, annotationAtSurface } = await import(compiledModule(new URL("../src/dissectionAnnotations.ts", import.meta.url)));
const layer = { preparation_version: 1, specimen: "bradipho-01", atlas: "atlas_brodmann", atlas_name: "Brodmann", epoch: "01", bytes: 4,
  coordinates: "source-unchanged", colors: "srgb8", source_sha256: "abc", regions: [{ id: 1, source_label: "2001", name: "Region 2001", acronym: "2001", color: "#11aa44", points: 10, triangles: 0 }] };

test("annotation manifests retain source identifiers and reject invalid geometry metadata", () => {
  assert.equal(validDissectionAnnotationLayer(layer), true);
  const preview = { ...layer, preparation_version: 2, sampling: { method: "voxel-grid-source-representatives", point_budget: 500000, source_points: 62000000, display_points: 10 } };
  assert.equal(validDissectionAnnotationLayer(preview), true);
  assert.equal(validDissectionAnnotationLayer({ ...preview, sampling: { ...preview.sampling, display_points: -1 } }), false);
  assert.equal(validDissectionAnnotationLayer({ ...preview, sampling: { ...preview.sampling, display_points: 9 } }), false);
  for (const patch of [{ colors: "unknown" }, { coordinates: "registered" }, { regions: [] }, { regions: [layer.regions[0], layer.regions[0]] },
    { bytes: 257 * 1024 ** 2 }, { regions: [{ ...layer.regions[0], color: "red" }] }, { regions: [{ ...layer.regions[0], points: -1 }] }]) {
    assert.equal(validDissectionAnnotationLayer({ ...layer, ...patch }), false);
  }
});

test("surface picking prefers a coplanar annotation but never a region hidden behind the brain", () => {
  const hit = (id, distance) => ({ distance, object: { userData: { bradipho_region_id: id } } });
  assert.equal(annotationAtSurface([hit(1, 1)], 1, 1e-6), 1);
  assert.equal(annotationAtSurface([hit(1, 1.01)], 1, 1e-6), null);
  assert.equal(annotationAtSurface([hit(1, 1.01), hit(2, 1 + 1e-8)], 1, 1e-6), 2);
});

test("the atlas catalogue and read-only routes expose only complete prepared annotation layers", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-annotations-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "Bradipho/prepared/spc-01/annotations/atlas_brodmann/01");
  mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, "manifest.json"), JSON.stringify(layer)); writeFileSync(join(folder, "model.glb"), "test");
  const incomplete = join(root, "Bradipho/prepared/spc-01/annotations/atlas_brodmann/02");
  mkdirSync(incomplete); writeFileSync(join(incomplete, "manifest.json"), JSON.stringify({ ...layer, epoch: "02" }));
  const get = async (url, method = "GET") => {
    const response = new PassThrough(); const chunks = [], headers = {};
    response.statusCode = 200; response.setHeader = (key, value) => { headers[key] = value; };
    response.on("data", (value) => chunks.push(Buffer.from(value)));
    const done = new Promise((resolve, reject) => { response.once("finish", resolve); response.once("error", reject); });
    assert.equal(serveBradiphoAnnotations({ url, method }, response, root), true);
    await done; return { status: response.statusCode, headers, body: Buffer.concat(chunks).toString() };
  };
  const prefix = "/api/dissection/reference/bradipho-01/annotations";
  const catalog = JSON.parse((await get(prefix)).body);
  assert.equal(catalog.atlases.length, 1); assert.equal(catalog.atlases[0].name, "Brodmann");
  assert.deepEqual(catalog.atlases[0].epochs.map((entry) => entry.epoch), ["01"]);
  const item = catalog.atlases[0].epochs[0];
  assert.equal((await get(item.model_url)).body, "test");
  assert.equal(JSON.parse((await get(item.manifest_url)).body).regions[0].name, "Region 2001");
  const leftFolder=join(root,"Bradipho/prepared/spc-02/annotations/atlas_brodmann/01");
  mkdirSync(leftFolder,{recursive:true});writeFileSync(join(leftFolder,"model.glb"),"left");
  writeFileSync(join(leftFolder,"manifest.json"),JSON.stringify({...layer,specimen:"bradipho-02"}));
  const leftPrefix=prefix.replace("bradipho-01","bradipho-02");
  const leftCatalog=JSON.parse((await get(leftPrefix)).body);
  assert.equal((await get(leftCatalog.atlases[0].epochs[0].model_url)).body,"left");
  writeFileSync(join(leftFolder,"manifest.json"),JSON.stringify(layer));
  assert.equal((await get(leftPrefix+"/atlas_brodmann/01/model.glb")).status,404,"Specimen identity must match its annotation route");
  for (const path of ["/../other/01/model.glb", "/atlas_brodmann/02/model.glb", "/atlas_brodmann/01/source.ply", "/atlas_brodmann/01/../../manifest.json"]) {
    const response = await get(prefix + path); assert.equal(response.status, 404); assert.match(response.headers["Content-Type"], /application\/json/);
  }
  assert.equal((await get(prefix, "POST")).status, 405);
  const surface = {bytes:8,region_ids:[1],visual_only:true,method:"nearest-source-to-face-centers",mapped_triangles:1,total_triangles:2,distance_limit_source_units:.01,source_model_bytes:9,source_file_sha256:"a".repeat(64)};
  const withSurface = {...layer,preparation_version:3,surface,sampling:{method:"voxel-grid-source-representatives",point_budget:500000,source_points:100,display_points:10}};
  assert.equal(validDissectionAnnotationLayer(withSurface),true);
  assert.equal(validDissectionAnnotationLayer({...withSurface,preparation_version:4}),false);
  assert.equal(validDissectionAnnotationLayer({...withSurface,preparation_version:4,surface:{...surface,color_method:"matched-source-point-rgba"}}),true);
  assert.equal(validDissectionAnnotationLayer({...withSurface,surface:{...surface,region_ids:[99]}}),false);
  writeFileSync(join(folder,"manifest.json"),JSON.stringify(withSurface));writeFileSync(join(folder,"surface.glb"),"surface!");
  const photo=join(root,"Bradipho/prepared/spc-01/pilot");mkdirSync(photo,{recursive:true});
  writeFileSync(join(photo,"model.glb"),"phototest");writeFileSync(join(photo,"manifest.json"),JSON.stringify({bytes:9,source_sha256:"a".repeat(64)}));
  assert.equal((await get(prefix+"/atlas_brodmann/01/surface.glb")).body,"surface!");
  writeFileSync(join(photo,"manifest.json"),JSON.stringify({bytes:9,source_sha256:"b".repeat(64)}));
  assert.equal((await get(prefix+"/atlas_brodmann/01/surface.glb")).status,404);
});
