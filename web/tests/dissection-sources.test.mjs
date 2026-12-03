import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { compiledModule } from "./render-module.mjs";
const { dissectionSource, dissectionObjPreview } = await import(compiledModule(new URL("../server/dissectionSources.ts", import.meta.url)));

test("OBJ comparison only exposes a complete published source bundle", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const job = join(root, "Mesh/imports/jobs/11111111-1111-1111-1111-111111111111");
  const source = join(job, "source"); mkdirSync(source, { recursive: true });
  const metadata = { stage: "04", source_file: "brain.obj", texture_file: "brain.jpg" };
  for (const name of ["brain.obj", "brain.mtl", "brain.jpg"]) writeFileSync(join(source, name), "test");
  assert.equal(dissectionSource(root, metadata, true).bytes, 12);
  writeFileSync(join(job, "preparation-timings.json"), JSON.stringify({ status: "completed", stage: "04" }));
  assert.equal(dissectionSource(root, metadata, true).bytes, 12);
  assert.equal(dissectionSource(root, { ...metadata, stage: "05" }, true), null);
  assert.equal(dissectionSource(root, { ...metadata, source_file: "../brain.obj" }, true), null);
  assert.equal(dissectionSource(root, { ...metadata, texture_file: "../brain.jpg" }, true), null);
  const duplicate = join(root, "Mesh/imports/jobs/22222222-2222-2222-2222-222222222222/source");
  mkdirSync(duplicate, { recursive: true });
  for (const name of ["brain.obj", "brain.mtl", "brain.jpg"]) writeFileSync(join(duplicate, name), "test");
  assert.equal(dissectionSource(root, metadata, true), null, "Ambiguous legacy bundles must not be guessed");
  rmSync(duplicate, { recursive: true });
  rmSync(join(source, "brain.mtl"));
  assert.equal(dissectionSource(root, metadata, true), null);
});

test("OBJ previews require matching GLB provenance and complete fixed asset files", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-obj-preview-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "obj"); mkdirSync(directory);
  const metadata = { stage: "08b", bytes: 42, texture_sha256: "photo" };
  for (const name of ["model.obj", "material.mtl", "texture.jpg"]) writeFileSync(join(directory, name), "test");
  const manifest = { version: 1, stage: "08b", source_glb_bytes: 42, texture_sha256: "photo", bytes: 12 };
  writeFileSync(join(directory, "manifest.json"), JSON.stringify(manifest));
  assert.equal(dissectionObjPreview(root, metadata).bytes, 12);
  assert.equal(dissectionObjPreview(root, { ...metadata, bytes: 43 }), null);
  assert.equal(dissectionObjPreview(root, { ...metadata, texture_sha256: "other" }), null);
  rmSync(join(directory, "model.obj"));
  assert.equal(dissectionObjPreview(root, metadata), null);
});

test("demo sources are resolved separately from imported jobs", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-demo-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "Mesh"));
  for (const name of ["brain.obj", "brain.mtl", "brain.jpg"]) writeFileSync(join(root, "Mesh", name), "demo");
  const metadata = { stage: "01", source_file: "brain.obj", texture_file: "brain.jpg" };
  assert.equal(dissectionSource(root, metadata, false).bytes, 12);
  assert.equal(dissectionSource(root, metadata, true), null);
  assert.equal(dissectionSource(root, { ...metadata, source_file: "brain.glb" }, false), null);
});
