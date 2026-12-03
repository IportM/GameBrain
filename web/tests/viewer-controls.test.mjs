import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compiledModule } from "./render-module.mjs";

const { ViewerDisplayControls, ViewerSidebarHeader } = await import(compiledModule(new URL("../src/ViewerControls.tsx", import.meta.url)));
const { default: CompactNumberInput, formatCompactNumber } = await import(compiledModule(new URL("../src/CompactNumberInput.tsx", import.meta.url)));
const defaults = {
  mode: "none", direction: "negative", sideLabels: { negative: "Anterior", positive: "Posterior" },
  opacity: .35, opacityVisible: false, onModeChange() {}, onDirectionChange() {}, onOpacityChange() {},
};
const display = (props = {}) => renderToStaticMarkup(createElement(ViewerDisplayControls, { ...defaults, ...props }));

test("an unmasked scalar image only enables the slice-plane display", () => {
  const html = display({ mode: "plane", brainAvailable: false });
  assert.equal((html.match(/disabled=""/g) ?? []).length, 2);
  assert.match(html, /aria-pressed="true"[^>]*>Slice plane/);
});

test("shared display controls retain the existing labels and conditional settings", () => {
  const whole = display();
  for (const label of ["Whole brain", "Slice plane", "Clipped brain"]) assert.ok(whole.includes(label));
  assert.doesNotMatch(whole, /Retained side|Context opacity/);
  const clipped = display({ mode: "clip", opacityVisible: true });
  for (const label of ["Retained side", "Anterior", "Posterior", "Context opacity", "35%"]) assert.ok(clipped.includes(label));
  assert.match(clipped, /min="10" max="100" step="5"/);
  assert.match(clipped, /id="context-opacity" class="viewer-range"/);
  assert.match(clipped, /--range-progress:27\.777/);
});

test("compact intensity fields shorten display without changing stored values or calling onChange", () => {
  let changes = 0;
  const value = .022049568593502045;
  const html = renderToStaticMarkup(createElement(CompactNumberInput, { value, onChange() { changes++; } }));
  assert.match(html, /value="0\.0220496"/);
  assert.ok(html.includes(`title="${value}"`));
  assert.equal(changes, 0);
  assert.equal(formatCompactNumber(0), "0");
  assert.equal(formatCompactNumber(-.000000123456789), "-1.23457e-7");
  assert.equal(formatCompactNumber(123456789), "123457000");
});

test("shared sidebar header has identical centering and collapse controls", () => {
  const header = (collapsed) => renderToStaticMarkup(createElement(ViewerSidebarHeader, { collapsed, onToggle() {}, onCenter() {} }));
  assert.match(header(false), /3D view/);
  assert.equal((header(false).match(/<button/g) ?? []).length, 2);
  assert.equal((header(true).match(/<button/g) ?? []).length, 1);
});
