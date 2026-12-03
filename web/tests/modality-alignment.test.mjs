import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compiledModule } from "./render-module.mjs";

const { default: ModalityAlignment } = await import(compiledModule(new URL("../src/ModalityAlignment.tsx", import.meta.url)));
const render = (aligned = false, disabled = false) => renderToStaticMarkup(createElement(ModalityAlignment, {
  aligned, disabled, onAlignedChange() {},
}));

test("same-subject session alignment is assumed without adding another confirmation step", () => {
  const html = render();
  assert.match(html, /same subject and session/);
  assert.match(html, /assumed to be already aligned/);
  assert.match(html, /No anatomical registration is performed/);
  assert.doesNotMatch(html, /checked=""|<select|type="file"|role="tab"/);
  assert.doesNotMatch(html, /type="checkbox"/);
});

test("modalities use the active reference and retain a server-side alignment declaration", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const action = app.slice(app.indexOf("const importModality ="), app.indexOf("const deleteModality ="));
  assert.match(action, /if \(!modalityFile/);
  assert.match(action, /"X-Modality-Alignment": "reference-aligned"/);
  assert.doesNotMatch(app, /SessionImport|selectedSessionId|modalitySession|modalityTask|\/api\/sessions\/import/);
});
