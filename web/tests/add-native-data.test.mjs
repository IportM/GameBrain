import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compiledModule } from "./render-module.mjs";

const { default: AddNativeDataDialog } = await import(compiledModule(new URL("../src/AddNativeDataDialog.tsx", import.meta.url)));
const render = (props = {}) => renderToStaticMarkup(createElement(AddNativeDataDialog, {
  reference: "subject_FA.nii.gz", file: null, busy: false, stopping: false, error: "", progress: null,
  onFile() {}, onAdd() {}, onClose() {}, onStop() {}, ...props,
}));

test("adding RGB identifies its reference and does not offer a new reference import", () => {
  const html = render();
  for (const label of ["Add data", "Reference image", "subject_FA.nii.gz", "Choose RGB image"]) assert.ok(html.includes(label));
  assert.match(html, /disabled="">Add RGB/);
  assert.doesNotMatch(html, /Image type|Anatomical reference|Scalar image/);
});

test("selected RGB can be added and progress still exposes Stop", () => {
  assert.doesNotMatch(render({ file: { name: "rgb.nii.gz", size: 1024 } }), /disabled="">Add RGB/);
  const busy = render({ busy: true, file: { name: "rgb.nii.gz", size: 1024 } });
  assert.match(busy, /Continue in background/);
  assert.match(busy, /Stop/);
  assert.match(busy, /disabled="">Add RGB/);
});

test("the attachment form returns to My data without offering reference replacement", () => {
  const html = render({ kind: "tractogram", onBack() {}, onKind() {} });
  for (const label of ["My data", "Reference image", "Tractogram (.trk)", "Choose tractogram", "Add tractogram"]) assert.ok(html.includes(label));
  assert.doesNotMatch(html, /role="tab"|Replace reference/);
  assert.match(html, /accept="\.trk"/);
  assert.doesNotMatch(html, /Choose RGB image/);
});

test("FA is available as attached data, with its own scalar file picker and action", () => {
  const html = render({ kind: "fa", reference: "subject_RGB.nii.gz", onKind() {} });
  for (const label of ["FA image", "Choose FA image", "Add FA", "subject_RGB.nii.gz"]) assert.ok(html.includes(label));
  assert.match(html, /value="fa" selected=""/);
  assert.doesNotMatch(html, /Choose RGB image|Choose tractogram/);
  assert.match(html, /disabled="">Add FA/);
  const selected = render({ kind: "fa", file: { name: "fa.nii.gz", size: 2048 }, onKind() {} });
  assert.match(selected, /NIfTI FA/);
  assert.doesNotMatch(selected, /disabled="">Add FA/);
});

test("choosing an attachment file preserves the explicitly selected FA/RGB/tractogram type", () => {
  const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const attachment = source.slice(source.indexOf("<AddNativeDataDialog"));
  const fileHandler = attachment.match(/onFile=\{\(file\) => \{([^}]+)\}\}/)?.[1];
  assert.ok(fileHandler);
  assert.match(fileHandler, /setNativeDataFile\(file\)/);
  assert.doesNotMatch(fileHandler, /setNativeDataKind/);
});

test("changing data type keeps the file and only blocks incompatible extensions", () => {
  const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const attachment = source.slice(source.indexOf("<AddNativeDataDialog"));
  const handler = attachment.match(/onKind=\{\(kind\) => \{([^}]+)\}\}/)?.[1];
  assert.ok(handler);
  assert.match(handler, /setNativeDataKind\(kind\)/);
  assert.doesNotMatch(handler, /setNativeDataFile/);
  const file = { name: "subject_fa.nii.gz", size: 2048 };
  for (const kind of ["rgb", "fa"]) {
    const html = render({ kind, file, onKind() {} });
    assert.match(html, /subject_fa.nii.gz/);
    assert.doesNotMatch(html, /disabled="">Add (FA|RGB)/);
  }
  const incompatible = render({ kind: "tractogram", file, onKind() {} });
  assert.match(incompatible, /subject_fa.nii.gz/);
  assert.match(incompatible, /File type does not match/);
  assert.match(incompatible, /disabled="">Add tractogram/);
});
