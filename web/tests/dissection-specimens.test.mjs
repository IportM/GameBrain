import assert from "node:assert/strict";
import { test } from "node:test";
import { PassThrough } from "node:stream";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compiledModule } from "./render-module.mjs";
const { serveDissection } = await import(compiledModule(new URL("../server/dissection.ts", import.meta.url)));

test("the public specimen catalogue is separate from personal epochs and serves only prepared GLBs", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-specimens-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const put = (folder, stage, reference) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "model.glb"), "glb-test");
    writeFileSync(join(folder, "manifest.json"), JSON.stringify({ version: 2, stage, quality: "full", source_file: `epoch-${stage}.ply`,
      bytes: 8, bounds: [[10, 20, 30], [11, 21, 31]], vertices: 3, triangles: 1, texture_size: [2, 2], texture_sha256: "photo",
      ...(reference ? { specimen: "bradipho-01", bradipho_preparation: 1 } : {}),
    }));
  };
  put(join(root, "Mesh/imports/prepared/stages/08"), "08", false);
  put(join(root, "Bradipho/prepared/spc-01/pilot"), "01", true);
  put(join(root, "Bradipho/prepared/spc-01/stages/08"), "08", true);
  put(join(root, "Bradipho/prepared/spc-01/stages/09"), "09", false); // Incomplete publication.
  const preview = join(root, "Bradipho/prepared/spc-01/pilot/preview"); put(preview, "01", true);
  const previewManifest = JSON.parse(readFileSync(join(preview, "manifest.json")));
  writeFileSync(join(preview, "manifest.json"), JSON.stringify({ ...previewManifest, quality: "preview" }));
  const reportFolder = join(root, "Bradipho/prepared/spc-01/pilot");
  writeFileSync(join(reportFolder, "boundary.json"), JSON.stringify({ stage: "01", candidates: [] }));
  writeFileSync(join(reportFolder, "closure.json"), JSON.stringify({ stage: "01", display_only: true, surfaces: [] }));
  const get = async (url) => {
    const response = new PassThrough(); const chunks = [];
    response.statusCode = 200; response.setHeader = () => {};
    response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    const done = new Promise((resolve, reject) => { response.once("finish", resolve); response.once("error", reject); });
    if (!serveDissection({ method: "GET", url }, response, root)) { response.statusCode = 404; response.end(); }
    await done;
    const body = Buffer.concat(chunks).toString();
    return { status: response.statusCode, json: () => JSON.parse(body), text: () => body };
  };
  const personal = (await get("/api/dissection/stages")).json();
  assert.deepEqual(personal.series.stages.map((entry) => entry.stage), ["08"]);
  const catalog = (await get("/api/dissection/specimens")).json();
  const specimen = catalog.specimens[0];
  assert.equal(specimen.id, "bradipho-01");
  assert.equal(specimen.reference, true);
  assert.equal(specimen.hemisphere, "right");
  assert.match(specimen.attribution.license, /BY-NC-SA/);
  assert.deepEqual(specimen.stages.map((entry) => entry.stage), ["01", "08"]);
  assert.ok(specimen.stages.every((entry) => !entry.obj && entry.model_url.startsWith("/api/dissection/reference/bradipho-01/")));
  assert.equal((await get(specimen.stages[0].model_url)).text(), "glb-test");
  assert.equal((await get(specimen.stages[0].preview.model_url)).text(), "glb-test");
  assert.equal((await get(specimen.stages[0].closure_url)).json().display_only, true);
  assert.deepEqual((await get(specimen.stages[0].boundary_url)).json().candidates, []);
  const left = join(root, "Bradipho/prepared/spc-02/pilot");
  put(left,"01",true);
  const leftMetadata=JSON.parse(readFileSync(join(left,"manifest.json")));
  writeFileSync(join(left,"manifest.json"),JSON.stringify({...leftMetadata,specimen:"bradipho-02",hemisphere:"left"}));
  writeFileSync(join(left,"model.glb"),"leftside");
  const both=(await get("/api/dissection/specimens")).json().specimens;
  assert.deepEqual(both.map(s=>s.id),["bradipho-01","bradipho-02"]);
  assert.equal(both[1].hemisphere,"left");
  assert.equal((await get(both[1].stages[0].model_url)).text(),"leftside");
  assert.equal((await get(both[0].stages[0].model_url)).text(),"glb-test");
  put(join(root,"Bradipho/prepared/spc-02/stages/08"),"08",true);
  assert.equal((await get("/api/dissection/reference/bradipho-02/stages/08/model.glb")).status,404,"A specimen 01 manifest cannot be served as specimen 02");
  for (const path of ["/api/dissection/reference/bradipho-01/stages/09/model.glb", "/api/dissection/reference/other/stages/01/model.glb", "/api/dissection/reference/bradipho-01/stages/01/source.obj", "/api/dissection/reference/bradipho-01/stages/01/manifest.json"]) {
    assert.equal((await get(path)).status, 404);
  }
  rmSync(join(root, "Mesh"), { recursive: true, force: true });
  assert.equal((await get("/api/dissection/stages")).json().series, null);
  assert.equal((await get("/api/dissection/specimens")).json().specimens.length, 2);
});

test("reference closure actions identify their specimen and refresh the reference catalogue", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /dissectionSeries.reference \? \{ specimen: dissectionSeries.id \} : \{\}/);
  assert.match(app, /setReferenceDissections\(result.specimens\); setDissectionSpecimenId\(specimen\)/);
  assert.match(app, /aria-label="Dissection specimen"/);
  assert.match(app, /setDissectionSpecimenId\(result.series.id\)/);
  assert.match(app, /dissectionEpochs.current\[dissectionSeries.id\]/);
});
