import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compiledModule } from "./render-module.mjs";
const { default: MyDataDialog } = await import(compiledModule(new URL("../src/MyDataDialog.tsx", import.meta.url)));
const { nativeAttachmentItems } = await import(compiledModule(new URL("../src/useNativeAttachments.ts", import.meta.url)));
const { ViewerAdvancedControls } = await import(compiledModule(new URL("../src/ViewerControls.tsx", import.meta.url)));
const image = { hasViewerAssets: true, fileName: "subject_RARE.nii.gz", viewerManifest: {}, status: "completed" };
const defaults = { image, registration: { status: "idle", hasNativeAssets: false }, modalities: [], busy: false,
  onClose() {}, onViewReference() {}, onImportSpace() {}, onImportData() {}, onAdd() {}, onRegistration() {}, onDeleteReference() {}, onViewModality() {}, onDeleteModality() {} };
const render = (props = {}) => renderToStaticMarkup(createElement(MyDataDialog, { ...defaults, ...props }));

test("one data hub distinguishes native spaces, attachment import and registration", () => {
  const html = render({ modalities: [{ id: "t1", name: "T1 map", sourceFile: "subject_T1.nii.gz" }] });
  for (const text of ["My data", "Reference image", "subject_RARE.nii.gz", "Import native space", "Attached data", "Add data", "T1 map", "Allen registration", "Set up registration", "Remove reference and attached data"]) assert.ok(html.includes(text));
  assert.doesNotMatch(html, /role="tab"/);
});

test("RGB without FA cannot start Allen registration, but data import remains available", () => {
  const html = render({ image: { ...image, viewerManifest: { import_mode: "native", native: { image_kind: "rgb" } } } });
  assert.match(html, /FA image required/);
  assert.match(html, /disabled="">Set up registration/);
  assert.doesNotMatch(html, /disabled=""><svg[^]*?Add data/);
});

test("running registration can be monitored while destructive actions stay locked", () => {
  const html = render({ busy: true, registration: { status: "running", hasNativeAssets: false } });
  assert.match(html, /Running/);
  assert.match(html, />View progress<\/button>/);
  assert.match(html, /disabled=""><svg[^]*?Import native space/);
});

test("native inventories retain type and stable IDs, including FA attached to RGB", () => {
  assert.deepEqual(nativeAttachmentItems({ rgb: { source_file: "rgb.nii.gz" } }, { results: [{ id: "bundle", source_file: "fibres.trk" }] }, "fa.nii.gz"), [
    { id: "rgb", kind: "RGB", name: "rgb.nii.gz" }, { id: "fa", kind: "FA", name: "fa.nii.gz" }, { id: "tract:bundle", kind: "Tractogram", name: "fibres.trk" },
  ]);
});

test("advanced controls are shared and closed by default, without losing their contents", () => {
  const html = renderToStaticMarkup(createElement(ViewerAdvancedControls, null, "Inspect open boundaries"));
  assert.match(html, /<summary>Advanced<\/summary>/);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/);
  for (const file of ["NativeViewer.tsx", "DissectionViewer.tsx"]) assert.match(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"), /<ViewerAdvancedControls>/);
});

test("adding a space saves settings before upload and attachment file choice cannot invoke it", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const start = app.slice(app.indexOf("const startRegistration ="), app.indexOf("const startAllenRegistration ="));
  assert.ok(start.indexOf("flushSpaceSettings") < start.indexOf('uploadTaskFile("/api/import/start"'));
  assert.doesNotMatch(start, /window.confirm/);
  const add = app.slice(app.indexOf("const addNativeData ="), app.indexOf("const startRegistration ="));
  assert.doesNotMatch(add, /\/api\/import\/start/);
});

test("library picker lists independent spaces and locks additions at the limit", () => {
  const spaces = { activeId: "fa", limit: 2, spaces: [{ id: "rare", name: "Subject RARE", kind: "anatomical" }, { id: "fa", name: "Subject FA", kind: "scalar" }] };
  const html = render({ spaces });
  assert.match(html, /aria-label="Active native space"/);
  assert.match(html, /value="fa" selected=""/);
  assert.match(html, /Library full/);
  assert.match(html, /disabled=""><svg[^]*?Import native space/);
  assert.match(html, /<button type="button"><svg[^]*?Import data<\/button>/);
  assert.match(render({ spaces, busy: true }), /aria-label="Active native space"[^>]*disabled/);
});

test("the general import entry is retained after anatomical and diffusion imports and shares the existing dialog", () => {
  for (const viewerManifest of [{}, { import_mode: "native", native: { image_kind: "scalar" } }, { import_mode: "native", native: { image_kind: "rgb" } }]) {
    assert.match(render({ image: { ...image, viewerManifest } }), /Import data<\/button>/);
  }
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /onImportSpace=\{openDataImport\} onImportData=\{openDataImport\}/);
  assert.match(app, /const openDataImport = \(\) => \{ closeTaskDialogs\(\); setDataImportKind\("image"\); setRegistrationOpen\(true\); \}/);
});
