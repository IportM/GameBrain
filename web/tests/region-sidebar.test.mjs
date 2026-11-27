import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compiledModule } from "./render-module.mjs";

const { default: RegionSidebar } = await import(compiledModule(new URL("../src/RegionSidebar.tsx", import.meta.url)));
const { updateRegionSelection } = await import(compiledModule(new URL("../src/regionSelection.ts", import.meta.url)));
const motor = { id: 315, name: "Isocortex", acronym: "Isocortex", color: "#70FF71", parentId: null, parentName: null, path: [997, 315], maskValue: 1, meshAvailable: true };
const props = {
  available: true, structures: [motor], detailRegion: motor, selections: [], selectedId: null,
  selectedIds: new Set(), selectedSides: new Map(), hemisphereControls: false, bilateral: false,
  search: "", wholeBrainVisible: true, isolated: false, regionById: new Map([[315, motor]]),
  onBilateral() {}, onSearch() {}, onWholeBrain() {}, onReset() {}, onHover() {}, onSelect() {}, onIsolate() {}, onRemove() {},
};
const render = (changes = {}) => renderToStaticMarkup(createElement(RegionSidebar, { ...props, ...changes }));

test("the shared sidebar retains the tree, official colours and native display controls", () => {
  const html = render();
  assert.match(html, /role="tree"/);
  assert.match(html, /#70FF71/);
  assert.match(html, /Isocortex/);
  assert.match(html, /Whole brain/);
  assert.match(html, /Reset/);
  assert.doesNotMatch(html, /Isolate/);
});

test("selection and isolation share the same Isolate and Back actions", () => {
  const selected = { id: 315, detailed: true, hemisphere: "both" };
  const state = { selections: [selected], selectedId: 315, selectedIds: new Set([315]), selectedSides: new Map([[315, "Both"]]) };
  assert.match(render(state), /Isolate/);
  assert.match(render({ ...state, isolated: true }), /Back/);
  assert.doesNotMatch(render({ ...state, isolated: true }), />Isolate</);
});

test("multiple selections retain the same shift toggle and per-selection removal controls", () => {
  const first = { id: 315, detailed: true, hemisphere: "both" };
  const second = { id: 549, detailed: true, hemisphere: "both" };
  const selections = updateRegionSelection([first], second, true);
  assert.equal(selections.length, 2);
  assert.deepEqual(updateRegionSelection(selections, first, true), [second]);
  const html = render({ selections, selectedIds: new Set([315, 549]) });
  assert.match(html, /2 selections/);
  assert.match(html, /aria-label="Remove Isocortex/);
});

test("Allen, RARE and FA use one region sidebar rather than separate trees and selection state", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const native = readFileSync(new URL("../src/NativeViewer.tsx", import.meta.url), "utf8");
  assert.equal((app.match(/<RegionSidebar\b/g) ?? []).length, 1);
  assert.match(app, /regionSidebar=\{regionSidebar\}/);
  assert.match(app, /selections=\{selectedRegions\}/);
  assert.match(native, /registrationRevision && regionSidebar/);
  assert.match(native, /<SliceViewport zoomEnabled/);
  assert.doesNotMatch(native, /setSelectedRegionId|native-selected-region/);
  assert.match(native, /<ViewerOrbitControls/);
  assert.match(readFileSync(new URL("../src/AtlasScene.tsx", import.meta.url), "utf8"), /<ViewerOrbitControls/);
});
