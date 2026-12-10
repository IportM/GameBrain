import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compiledModule } from "./render-module.mjs";
const { validateMeshFiles, validateMeshBatch, meshEpochs, meshTimingLog, normalizeMeshStage, suggestedMeshStage } = await import(compiledModule(new URL("../src/dissectionImport.ts", import.meta.url)));
const { default: Panel } = await import(compiledModule(new URL("../src/DissectionImportPanel.tsx", import.meta.url)));
const file = (name, size = 10) => ({ name, size });

test("one picker accepts an OBJ bundle or a standalone GLB and explains associated files in bold", () => {
  const html = renderToStaticMarkup(createElement(Panel, { disabled: false, onClose() {}, onOpen: async () => {}, onStop() {} }));
  assert.match(html, /<strong>For OBJ files, also select the matching MTL and texture files\.<\/strong>/);
  assert.match(html, /type="file" multiple=""/);
  assert.match(html, /Choose files/);
  assert.match(html, /OBJ bundles for automatic conversion to GLB/);
  assert.equal(validateMeshFiles([file("brain.obj"), file("brain.mtl"), file("brain.jpg")]), "");
  assert.equal(validateMeshFiles([file("brain.glb")]), "");
  assert.match(validateMeshFiles([file("brain.obj")]), /Missing MTL/);
  assert.match(validateMeshFiles([file("brain.obj"), file("brain.mtl")]), /Missing texture/);
});

test("stage suggestions use explicit stage markers, not subject or reference numbers", () => {
  assert.equal(suggestedMeshStage([file("sub-20_epo-08_ref-01_mesh.obj"), file("photo01.jpg")]), "08");
  assert.equal(suggestedMeshStage([file("brain_stage_8b.glb")]), "08b");
  assert.equal(suggestedMeshStage([file("brain_epoch_8b.glb")]), "08b");
  assert.equal(suggestedMeshStage([file("09.obj")]), "09");
  for (const name of ["sub-20_ref-01_mesh.obj", "model.glb", "epo-08_stage-09.obj", "epo-00.obj"]) assert.equal(suggestedMeshStage([file(name)]), "");
  assert.equal(normalizeMeshStage(" 8B "), "08b");
  assert.equal(normalizeMeshStage("99"), "99");
  for (const value of ["0", "00", "100", "8bb", "../8", 8, null]) assert.equal(normalizeMeshStage(value), null);
});

test("batch plans give each mesh an editable epoch and share OBJ sidecars without guessing associations", () => {
  const files = [file("brain_epoch_01.glb"), file("sub-20_epo-08_ref-01_mesh.obj"), file("sub-20_epo-09_ref-01_mesh.obj"), file("photo.mtl"), file("photo.jpg")];
  const epochs = meshEpochs(files);
  assert.deepEqual(epochs.map((epoch) => epoch.stage), ["01", "08", "09"]);
  assert.equal(validateMeshBatch(files, epochs), "");
  assert.match(validateMeshBatch(files, epochs, ["08"]), /Epoch 08 already exists/);
  assert.match(validateMeshBatch(files, epochs.map((epoch) => ({ ...epoch, stage: "01" }))), /listed more than once/);
  assert.match(validateMeshBatch(files, [{ ...epochs[0], stage: "" }, ...epochs.slice(1)]), /Enter an epoch/);
  assert.ok(validateMeshBatch(files, epochs.slice(1)));
  assert.ok(validateMeshBatch([file("01.glb"), file("01.GLB")], [{ mesh: "01.glb", stage: "01" }, { mesh: "01.GLB", stage: "02" }]));
  assert.equal(validateMeshBatch([file("01.glb"), file("02.glb")], meshEpochs([file("01.glb"), file("02.glb")])), "");
  assert.ok(validateMeshBatch([file("01.glb"), file("photo.jpg")], [{ mesh: "01.glb", stage: "01" }]));
  const sixteen = Array.from({ length: 16 }, (_, i) => String(i + 1).padStart(2, "0"))
    .flatMap((epoch) => [file(`${epoch}.obj`), file(`${epoch}.mtl`), file(`${epoch}.jpg`)]);
  assert.equal(validateMeshBatch(sixteen, meshEpochs(sixteen)), "");
});

test("ambiguous, unsafe, oversized and empty file selections are blocked before upload", () => {
  for (const files of [[], [file("../outside.obj")], [file("brain.glb"), file("brain.jpg")],
    [file("brain.obj"), file("other.obj")], [file("brain.glb", 0)], [file("brain.glb", 2_000_000_001)],
    [file("brain.obj"), file("brain.mtl"), file("brain.jpg"), file("BRAIN.JPG")]]) assert.ok(validateMeshFiles(files));
});

test("the technical log retains every detailed time with explicit units and non-additive totals", () => {
  assert.deepEqual(meshTimingLog(), []);
  const stages = Array.from({ length: 20 }, (_, i) => ({ name: `Step ${i}`, seconds: i + .125, completed: i !== 19 }));
  const lines = meshTimingLog({ version: 1, upload_seconds: 2, preparation_seconds: 45, python_seconds: 40,
    publication_seconds: .01, total_seconds: 50, stages });
  assert.match(lines.join("\n"), /Step 0: 0.125 s/);
  assert.match(lines.join("\n"), /Step 19: 19.125 s \(interrupted\)/);
  assert.match(lines.join("\n"), /includes Python startup/);
  assert.match(lines.at(-1), /do not add them together/);
});
