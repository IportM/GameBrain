import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { compiledModule } from "./render-module.mjs";
const { serveDissection } = await import(compiledModule(new URL("../server/dissection.ts", import.meta.url)));

class Response extends Writable {
  headers = {};
  chunks = [];
  statusCode = 200;
  setHeader(name, value) { this.headers[name] = value; }
  _write(chunk, encoding, callback) { this.chunks.push(Buffer.from(chunk)); callback(); }
}

async function request(root, url) {
  const response = new Response();
  const finished = new Promise((resolve, reject) => { response.once("finish", resolve); response.once("error", reject); });
  const handled = serveDissection({ method: "GET", url }, response, root);
  if (!handled) response.end();
  await finished;
  return { handled, headers: response.headers, status: response.statusCode, body: Buffer.concat(response.chunks) };
}

test("dissection assets stay unavailable until explicitly prepared and do not expose arbitrary paths", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "gamebrain-dissection-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.deepEqual(JSON.parse((await request(root, "/api/dissection/pilot")).body), { pilot: null });
  assert.equal((await request(root, "/api/dissection/pilot/model.glb")).status, 404);
  assert.equal((await request(root, "/api/dissection/pilot/../../private.txt")).handled, false);
});

test("prepared pilot metadata and binary are served without changing the original data", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "gamebrain-dissection-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "Mesh", "prepared", "pilot");
  await mkdir(directory, { recursive: true });
  const manifest = { stage: "01", triangles: 1, name: "synthetic" };
  const bytes = Buffer.from("synthetic binary surface");
  await writeFile(join(directory, "manifest.json"), JSON.stringify(manifest));
  await writeFile(join(directory, "model.glb"), bytes);
  assert.deepEqual(JSON.parse((await request(root, "/api/dissection/pilot")).body), { pilot: manifest });
  const asset = await request(root, "/api/dissection/pilot/model.glb?v=1");
  assert.equal(asset.headers["Content-Type"], "model/gltf-binary");
  assert.equal(asset.headers["Content-Length"], bytes.length);
  assert.deepEqual(asset.body, bytes);
});

test("the series lists complete stages in order and only exposes fixed model routes", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "gamebrain-dissection-series-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const stage of ["03", "01", "02"]) {
    const directory = join(root, "Mesh", "prepared", stage === "01" ? "pilot" : `stages/${stage}`);
    await mkdir(directory, { recursive: true });
    const bytes = Buffer.from(`surface-${stage}`);
    await writeFile(join(directory, "model.glb"), bytes);
    await writeFile(join(directory, "manifest.json"), JSON.stringify({
      version: 2, stage, bytes: stage === "02" ? bytes.length + 1 : bytes.length,
      bounds: [[0, 0, 0], [1, 2, 3]], texture_sha256: stage, model_url: "/private/file",
    }));
  }
  const catalog = JSON.parse((await request(root, "/api/dissection/stages")).body);
  assert.deepEqual(catalog.series.stages.map((stage) => stage.stage), ["01", "03"]);
  assert.equal(catalog.series.stages[1].model_url, "/api/dissection/stages/03/model.glb");
  assert.deepEqual(JSON.parse((await request(root, "/api/dissection/stages")).body), catalog);
  assert.equal((await request(root, "/api/dissection/stages/03/model.glb")).body.toString(), "surface-03");
  assert.equal((await request(root, "/api/dissection/stages/04/model.glb")).status, 404);
  assert.equal((await request(root, "/api/dissection/stages/../private.txt")).handled, false);
});

test("letter-suffixed stages keep their order and preview routes never expose source files", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "gamebrain-dissection-previews-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const stage of ["09", "08b", "08"]) {
    const directory = join(root, "Mesh/prepared/stages", stage);
    await mkdir(join(directory, "preview"), { recursive: true });
    const metadata = { version: 2, stage, bytes: 4, bounds: [[0, 0, 0], [1, 1, 1]], texture_sha256: stage };
    await writeFile(join(directory, "model.glb"), "full");
    await writeFile(join(directory, "manifest.json"), JSON.stringify(metadata));
    await writeFile(join(directory, "preview/model.glb"), "lite");
    await writeFile(join(directory, "preview/manifest.json"), JSON.stringify({ ...metadata, quality: "preview", model_url: "/unsafe" }));
  }
  const catalog = JSON.parse((await request(root, "/api/dissection/stages")).body).series;
  assert.deepEqual(catalog.stages.map(stage => stage.stage), ["08", "08b", "09"]);
  assert.equal(catalog.stages[1].preview.model_url, "/api/dissection/stages/08b/preview.glb");
  assert.equal((await request(root, catalog.stages[1].preview.model_url)).body.toString(), "lite");
  assert.equal((await request(root, "/api/dissection/stages/08b/model.glb")).body.toString(), "full");
  const boundary = join(root, "Mesh/prepared/stages/08b/boundary.json");
  await writeFile(boundary, JSON.stringify({ stage: "08b", candidates: [] }));
  const updated = JSON.parse((await request(root, "/api/dissection/stages")).body).series;
  assert.equal(updated.stages[1].boundary_url, "/api/dissection/stages/08b/boundary.json");
  const outline = await request(root, updated.stages[1].boundary_url);
  assert.equal(outline.headers["Content-Type"], "application/json; charset=utf-8");
  assert.equal(JSON.parse(outline.body).stage, "08b");
  await writeFile(join(root, "Mesh/prepared/stages/08b/closure.json"), JSON.stringify({ stage: "08b", display_only: true }));
  const withClosure = JSON.parse((await request(root, "/api/dissection/stages")).body).series;
  assert.equal(withClosure.stages[1].closure_url, "/api/dissection/stages/08b/closure.json");
  const closure = await request(root, withClosure.stages[1].closure_url);
  assert.equal(closure.headers["Content-Type"], "application/json; charset=utf-8");
  assert.equal(JSON.parse(closure.body).display_only, true);
  for (const path of ["/api/dissection/stages/../preview.glb", "/api/dissection/stages/08b/source.obj", "/api/dissection/stages/08b/preview/../../private.txt"]) {
    assert.equal((await request(root, path)).handled, false);
  }
});
