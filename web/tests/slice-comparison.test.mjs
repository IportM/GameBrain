import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compiledModule } from "./render-module.mjs";

const { default: SliceComparison } = await import(compiledModule(new URL("../src/SliceComparison.tsx", import.meta.url)));
const { default: InteractiveSlice } = await import(compiledModule(new URL("../src/InteractiveSlice.tsx", import.meta.url)));
const { ConnectivityReadout, SliceToolbar } = await import(compiledModule(new URL("../src/SliceToolbar.tsx", import.meta.url)));
const { consumeSliceZoomWheel, stepSliceZoom } = await import(compiledModule(new URL("../src/SliceViewport.tsx", import.meta.url)));
const { anchorSliceZoom, brainBounds, frameBrain } = await import(compiledModule(new URL("../src/sliceFraming.ts", import.meta.url)));
const { atlasSliceHemisphere, previewSelectionHemisphere, regionSelectionKey, selectionHemisphere, shouldReleaseRegionSelection, updateRegionSelection } = await import(compiledModule(new URL("../src/regionSelection.ts", import.meta.url)));
const { atlasPointHemisphere, atlasHemispherePlane } = await import(compiledModule(new URL("../src/hemisphereGeometry.ts", import.meta.url)));
const { ATLAS_VOLUME_CENTER_MM, MESH_CENTER_MM } = await import(compiledModule(new URL("../src/atlas.ts", import.meta.url)));
import { Vector3 } from "three";
const { buildRegionHighlights, withHoverHighlight } = await import(compiledModule(new URL("../src/regionHighlights.ts", import.meta.url)));

test("hovered and pinned voxel readouts show approximate Allen density, not encoded strength", () => {
  const render = (projection, injection, threshold, pinned) => renderToStaticMarkup(createElement(ConnectivityReadout, {
    inspection: { plane: "coronal", index: 2, regionId: null, strengths: { projection, injection } },
    threshold, pinned, region: null, onClear() {},
  }));
  // Alpha bytes produced by the Python exporter for 1% projection and 4% injection.
  for (const pinned of [false, true]) {
    const html = render(88 / 255, 51 / 255, 0.05, pinned);
    assert.match(html, /~0\.99%/);
    assert.match(html, /~4%/);
    assert.doesNotMatch(html, />35%<|>20%</);
  }
  assert.match(render(88 / 255, 51 / 255, 0.3, true), /Below min\./);
  const empty = render(0, null, 0, true);
  assert.match(empty, />No signal</);
  assert.match(empty, />Off</);
  assert.doesNotMatch(empty, />~?[\d.]+%</);
});

test("hover preview preserves selected highlights and disappears without changing selection", () => {
  const selected = Object.freeze([{ maskValue: 1, color: "#ff0000", detailed: false, hemisphere: "both" }]);
  const preview = { maskValue: 2, color: "#00ff00", detailed: false, hemisphere: "both" };
  const pixels = new Uint8ClampedArray([1, 0, 0, 255, 2, 0, 0, 255]);
  const mask = { width: 2, height: 1, pixels };
  const combined = withHoverHighlight(selected, preview);
  const shown = buildRegionHighlights(mask, null, combined);
  assert.deepEqual([...shown.pixels], [255, 0, 0, 235, 0, 255, 0, 235]);
  const cleared = buildRegionHighlights(mask, null, withHoverHighlight(selected, null));
  assert.deepEqual([...cleared.pixels], [255, 0, 0, 235, 0, 0, 0, 0]);
  assert.equal(selected.length, 1);
});

test("3D preview of the opposite hemisphere cannot replace the selected half", () => {
  assert.equal(previewSelectionHemisphere("left", "right"), "both");
  assert.equal(previewSelectionHemisphere("right", "left"), "both");
  assert.equal(previewSelectionHemisphere("both", "left"), "both");
  assert.equal(previewSelectionHemisphere("left", "left"), "left");
  assert.equal(previewSelectionHemisphere("left", null), "left");
  assert.equal(previewSelectionHemisphere(null, "right"), "right");
});
const { default: RegionTree } = await import(compiledModule(new URL("../src/RegionTree.tsx", import.meta.url)));
const { ALLEN_SLICE_ORIENTATION } = await import(compiledModule(new URL("../src/SliceOrientation.tsx", import.meta.url)));

test("Shift-click adds and removes regions, while ordinary clicks replace or clear", () => {
  const a = { id: 1, detailed: true }, b = { id: 2, detailed: false };
  assert.deepEqual(updateRegionSelection([], a), [a]);
  assert.deepEqual(updateRegionSelection([a], b, true), [a, b]);
  assert.deepEqual(updateRegionSelection([a, b], b, true), [a]);
  assert.deepEqual(updateRegionSelection([a, b], a), [a]);
  assert.deepEqual(updateRegionSelection([a], a), []);
  assert.deepEqual(updateRegionSelection([a, b], null), []);
  assert.deepEqual(updateRegionSelection([a, b], null, true), [a, b]);
  assert.deepEqual(updateRegionSelection([a], { ...a, detailed: false }, true), []);
});

test("Escape releases regions without stealing menu, dialog or text editing shortcuts", () => {
  const event = { key: "Escape", defaultPrevented: false, isComposing: false };
  assert.equal(shouldReleaseRegionSelection(event, false, false), true);
  assert.equal(shouldReleaseRegionSelection(event, true, false), false);
  assert.equal(shouldReleaseRegionSelection(event, false, true), false);
  assert.equal(shouldReleaseRegionSelection({ ...event, defaultPrevented: true }, false, false), false);
  assert.equal(shouldReleaseRegionSelection({ ...event, isComposing: true }, false, false), false);
  assert.equal(shouldReleaseRegionSelection({ ...event, key: "Enter" }, false, false), false);
});

test("left and right of the same region are independent selections without bilateral overlap", () => {
  const left = { id: 315, detailed: true, hemisphere: "left" };
  const right = { ...left, hemisphere: "right" };
  const both = { ...left, hemisphere: "both" };
  assert.notEqual(regionSelectionKey(left), regionSelectionKey(right));
  const pair = updateRegionSelection([left], right, true);
  assert.deepEqual(pair, [left, right]);
  assert.equal(selectionHemisphere(pair, 315), "both");
  assert.deepEqual(updateRegionSelection(pair, left, true), [right]);
  assert.equal(selectionHemisphere([left], 315), "left");
  assert.equal(selectionHemisphere([right], 315), "right");
  assert.deepEqual(updateRegionSelection(pair, both, true), [both]);
  assert.deepEqual(updateRegionSelection([both], left, true), [left]);
  assert.deepEqual(updateRegionSelection(pair, right), [right]);
});

test("Allen 3D hemisphere planes retain low ML on the left and high ML on the right", () => {
  const midline = ATLAS_VOLUME_CENTER_MM[2];
  const left = new Vector3(0, 0, -midline + 1), right = new Vector3(0, 0, -midline - 1);
  assert.ok(atlasHemispherePlane("right")[0].distanceToPoint(right) > 0);
  assert.ok(atlasHemispherePlane("right")[0].distanceToPoint(left) < 0);
  assert.ok(atlasHemispherePlane("left")[0].distanceToPoint(left) > 0);
  assert.ok(atlasHemispherePlane("left")[0].distanceToPoint(right) < 0);
  assert.deepEqual(atlasHemispherePlane("both"), []);
  assert.equal(atlasPointHemisphere(right.z), "right");
  assert.equal(atlasPointHemisphere(left.z), "left");
});

test("official Allen injection witnesses agree across slices, 3D picking and isolation planes", () => {
  // Hemisphere-tagged maximum injection voxels: 475616836 (left), 180709230 (right).
  for (const [mlUm, side] of [[2730, "left"], [7970, "right"]]) {
    const world = new Vector3(0, 0, -(mlUm / 1000 - MESH_CENTER_MM[2]));
    assert.equal(atlasPointHemisphere(world.z), side);
    assert.equal(atlasSliceHemisphere("coronal", mlUm / 11400, 0, 456), side);
    assert.equal(atlasSliceHemisphere("axial", mlUm / 11400, 0, 456), side);
    assert.equal(atlasSliceHemisphere("sagittal", 0, Math.floor(mlUm / 25), 456), side);
    assert.ok(atlasHemispherePlane(side)[0].distanceToPoint(world) > 0);
    assert.ok(atlasHemispherePlane(side === "left" ? "right" : "left")[0].distanceToPoint(world) < 0);
  }
});

test("the hovered or clicked location determines the hemisphere without a manual side selector", () => {
  assert.equal(atlasSliceHemisphere("coronal", 0.1, 100, 456), "left");
  assert.equal(atlasSliceHemisphere("coronal", 0.9, 100, 456), "right");
  assert.equal(atlasSliceHemisphere("axial", 0.1, 100, 456), "left");
  assert.equal(atlasSliceHemisphere("axial", 0.9, 100, 456), "right");
  assert.equal(atlasSliceHemisphere("sagittal", 0.9, 100, 456), "left");
  assert.equal(atlasSliceHemisphere("sagittal", 0.1, 350, 456), "right");
  const pick = (horizontal) => ({ id: 315, detailed: true, hemisphere: atlasSliceHemisphere("coronal", horizontal, 100, 456) });
  const left = updateRegionSelection([], pick(0.1));
  const pair = updateRegionSelection(left, pick(0.9), true);
  assert.equal(pair.length, 2);
  assert.deepEqual(updateRegionSelection(pair, pick(0.9), true), [pick(0.1)]);
});

test("unilateral 2D highlights follow R/L markers and the sagittal slice index", () => {
  const pixels = new Uint8ClampedArray(4 * 2 * 4);
  for (let i = 0; i < 8; i++) pixels[i * 4] = 1;
  const mask = { width: 4, height: 2, pixels };
  const base = { maskValue: 1, color: "#ff0000", detailed: false };
  const location = { plane: "coronal", index: 0, sagittalCount: 456 };
  const left = buildRegionHighlights(mask, null, [{ ...base, hemisphere: "left" }], location);
  const right = buildRegionHighlights(mask, null, [{ ...base, hemisphere: "right" }], location);
  assert.equal(left.pixels[3], 235);
  assert.equal(left.pixels[15], 0);
  assert.equal(right.pixels[3], 0);
  assert.equal(right.pixels[15], 235);
  const sagittalRight = { ...location, plane: "sagittal", index: 350 };
  assert.ok(buildRegionHighlights(mask, null, [{ ...base, hemisphere: "left" }], sagittalRight).pixels.every((value) => value === 0));
  assert.equal(buildRegionHighlights(mask, null, [{ ...base, hemisphere: "right" }], sagittalRight).pixels[3], 235);
});

test("both selected rows remain visibly and accessibly selected in the tree", () => {
  const structures = [1, 2].map((id) => ({ id, name: `Region ${id}`, acronym: `R${id}`, parentId: null, path: [id], color: "#ff0000" }));
  const html = renderToStaticMarkup(createElement(RegionTree, {
    structures, selectedId: 2, selectedIds: new Set([1, 2]), search: "", onHover() {}, onSelect() {},
  }));
  assert.match(html, /aria-multiselectable="true"/);
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 2);
  assert.equal((html.match(/region-tree-row is-selected/g) ?? []).length, 2);
});

test("one tree row exposes independent L/R targets without duplicating anatomy", () => {
  const structure = { id: 315, name: "Isocortex", acronym: "Isocortex", parentId: null, path: [315], color: "#70ff71" };
  const tree = (selections, hemisphereControls = true) => renderToStaticMarkup(createElement(RegionTree, {
    structures: [structure], selectedId: 315, selectedIds: new Set([315]), displayedIds: new Set(), search: "",
    selections, hemisphereControls, onHover() {}, onSelect() {},
  }));
  const left = { id: 315, detailed: true, hemisphere: "left" };
  const html = tree([left]);
  assert.equal((html.match(/role="treeitem"/g) ?? []).length, 1);
  assert.match(html, /aria-label="Left hemisphere: Isocortex"[^>]*aria-pressed="true"/);
  assert.doesNotMatch(html, /type="checkbox"/);
  assert.match(html, /aria-label="Right hemisphere: Isocortex"[^>]*aria-pressed="false"/);
  const both = tree([{ ...left, hemisphere: "both" }]);
  assert.equal((both.match(/aria-pressed="true"/g) ?? []).length, 2);
  const independent = tree([left, { ...left, hemisphere: "right" }]);
  assert.equal((independent.match(/aria-pressed="true"/g) ?? []).length, 2);
  assert.doesNotMatch(tree([left], false), /hemisphere: Isocortex/);
});

test("multiple highlight colors share a single overlay and respect detailed mask resolution", () => {
  const mask = (width, height, value, detailed = false) => {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const label = value(i);
      pixels[i * 4] = label & 255;
      if (detailed) { pixels[i * 4 + 1] = (label >> 8) & 255; pixels[i * 4 + 2] = (label >> 16) & 255; }
    }
    return { width, height, pixels };
  };
  const major = mask(2, 1, (i) => i + 1);
  const detail = mask(4, 2, (i) => i % 4 === 3 ? 1000 : 0, true);
  const rendered = buildRegionHighlights(major, detail, [
    { maskValue: 1, color: "#ff0000", detailed: false },
    { maskValue: 2, color: "#00ff00", detailed: false },
    { maskValue: 1000, color: "#0000ff", detailed: true },
  ]);
  assert.equal(rendered.width, 4);
  assert.deepEqual([...rendered.pixels.slice(0, 4)], [255, 0, 0, 235]);
  assert.deepEqual([...rendered.pixels.slice(8, 12)], [0, 255, 0, 235]);
  assert.deepEqual([...rendered.pixels.slice(12, 16)], [0, 0, 255, 235]);
  assert.equal(buildRegionHighlights(null, null, []), null);
});
const toolbar = (props = {}) => renderToStaticMarkup(createElement(SliceToolbar, {
  activePlane: "coronal", sliceResolution: 25, viewerSource: "subject",
  connectivityAvailable: true, connectivityControlsVisible: true,
  connectivityOpacity: 0.85, connectivityThreshold: 0.05, connectivityVisible: true,
  projectionVisible: true, injectionVisible: true,
  connectivityState: { experimentId: 42, hasViewerAssets: true, hasNativeViewerAssets: true, metadata: null },
  ...props,
}));

test("imported-image connectivity controls remain available during registration inspection", () => {
  for (const inspectionMode of [false, true]) {
    const html = toolbar({ inspectionMode });
    assert.match(html, /Show map/);
    assert.match(html, /Connectivity opacity/);
    assert.match(html, /Connectivity signal threshold/);
    assert.match(html, /Projections/);
    assert.match(html, /Injection/);
  }
});

test("threshold displays Allen densities while retaining the original slider progression", () => {
  const html = toolbar({ connectivityThreshold: .2 });
  assert.match(html, /Min\. density/);
  assert.match(html, /P = projections; I = injection\./);
  assert.match(html, /not a percentage of connected neurons/);
  assert.match(html, /projections 0\.01% to about 25%; injection 1% to 64%/);
  assert.match(html, /~ P 0\.298% \/ I 4%/);
  assert.match(html, /aria-valuetext="Approximate minimum Allen density: Projections 0\.298% \/ Injection 4%"/);
  assert.match(html, /max="80"[^>]*value="20"/);
  assert.doesNotMatch(html, />80 %</);
  assert.match(toolbar({ connectivityThreshold: .2, injectionVisible: false }), /~ P 0\.298%</);
  assert.match(toolbar({ connectivityThreshold: .2, projectionVisible: false }), /~ I 4%</);
});

test("an unprojected experiment offers native projection rather than ineffective sliders", () => {
  const html = toolbar({ connectivityAvailable: false });
  assert.match(html, /Project into my image/);
  assert.doesNotMatch(html, /Connectivity opacity/);
  assert.doesNotMatch(toolbar({ viewerSource: "allen", connectivityAvailable: false }), /Project into my image/);
});
const modality = { id: "t1", name: "T1 map", percentiles: [10, 90] };
const slice = createElement(InteractiveSlice, {
  plane: "coronal", index: 12, resolution: 25, hoveredRegionId: null,
  imageSrc: "/original.webp", modalityBrainOnly: true,
  onHoverRegion() {}, onSelectRegion() {},
});
const render = (props = {}) => renderToStaticMarkup(createElement(SliceComparison, {
  enabled: true, modalities: [modality], activeId: null, revision: "revision-1",
  className: "slice-image-wrap", onWheel() {}, ...props,
}, slice));

test("comparison shows the complete original reference filename", () => {
  const html = render({ referenceName: "sub-08_ses-5_T2map.nii.gz" });
  assert.match(html, /sub-08_ses-5_T2map\.nii\.gz \(reference\)/);
  assert.match(html, /aria-label="sub-08_ses-5_T2map\.nii\.gz \(reference\)"/);
});

test("single view preserves the original slice and has no comparison controls", () => {
  const html = render({ enabled: false });
  assert.match(html, /\/original.webp/);
  assert.doesNotMatch(html, /comparison-pane/);
});

test("Allen orientation markers follow the actual exported image axes in all planes", () => {
  assert.deepEqual(ALLEN_SLICE_ORIENTATION.coronal, { top: "Superior", bottom: "Inferior", left: "Left", right: "Right" });
  assert.deepEqual(ALLEN_SLICE_ORIENTATION.sagittal, { top: "Superior", bottom: "Inferior", left: "Anterior", right: "Posterior" });
  assert.deepEqual(ALLEN_SLICE_ORIENTATION.axial, { top: "Anterior", bottom: "Posterior", left: "Left", right: "Right" });
  for (const orientation of ["coronal", "sagittal", "axial"]) {
    const html = render({ enabled: false, orientation });
    assert.match(html, /aria-label="Anatomical orientation"/);
    for (const [edge, label] of Object.entries(ALLEN_SLICE_ORIENTATION[orientation])) {
      assert.ok(html.includes(`class="slice-orientation-${edge}" title="${label}" aria-label="${label}">${label[0]}</span>`));
    }
  }
  assert.doesNotMatch(render({ enabled: false, zoomEnabled: true }), /Anatomical orientation/);
});

test("slice zoom is bounded and available for Allen and imported single views", () => {
  assert.equal(stepSliceZoom(100, -1), 100);
  assert.equal(stepSliceZoom(100, 1), 125);
  assert.equal(stepSliceZoom(300, 1), 300);
  assert.equal(stepSliceZoom(125, -1), 100);
  assert.doesNotMatch(render({ enabled: false }), /Slice zoom/);
  const html = render({ enabled: false, zoomEnabled: true });
  assert.match(html, /Slice zoom/);
  assert.match(html, /aria-label="Zoom in"/);
  assert.match(html, /aria-label="Zoom out" disabled/);
  assert.match(html, /100%/);
  assert.match(render({ enabled: false, zoomEnabled: true, viewerSource: "allen" }), /Slice zoom/);
});

test("Ctrl+wheel consumes browser zoom while ordinary wheel remains available for slices", () => {
  const accumulated = { current: 0 }, steps = [];
  let prevented = 0, stopped = 0;
  const event = (deltaY, ctrlKey = true, deltaMode = 0) => ({ ctrlKey, deltaY, deltaMode,
    preventDefault() { prevented++; }, stopPropagation() { stopped++; } });
  const change = (value) => steps.push(value);
  consumeSliceZoomWheel(event(-60, false), accumulated, change);
  assert.equal(prevented, 0); assert.equal(stopped, 0);
  consumeSliceZoomWheel(event(-30), accumulated, change);
  consumeSliceZoomWheel(event(-30), accumulated, change);
  consumeSliceZoomWheel(event(60), accumulated, change);
  assert.deepEqual(steps, [1, -1]);
  assert.equal(prevented, 3); assert.equal(stopped, 3);
  consumeSliceZoomWheel(event(-4, true, 1), accumulated, change);
  assert.equal(steps.at(-1), 1);
});

test("cursor-anchored zoom keeps the pointed image location stationary, including after a pan", () => {
  for (const before of [{ zoom: 1, x: 0, y: 0 }, { zoom: 1.5, x: 80, y: -45 }]) {
    for (const anchor of [{ x: -140, y: 95 }, { x: 170, y: -80 }]) {
      for (const nextZoom of [1, 1.25, 2.75]) {
        const after = anchorSliceZoom(before, nextZoom, anchor);
        const imageX = (anchor.x - before.x) / before.zoom;
        const imageY = (anchor.y - before.y) / before.zoom;
        assert.ok(Math.abs(imageX * nextZoom + after.x - anchor.x) < 1e-10);
        assert.ok(Math.abs(imageY * nextZoom + after.y - anchor.y) < 1e-10);
      }
    }
  }
});

test("brain framing uses the mask rather than head intensities or image center", () => {
  const mask = new Uint8Array(100 * 100);
  for (let y = 5; y < 35; y++) for (let x = 20; x < 80; x++) mask[y * 100 + x] = 1;
  const bounds = brainBounds(mask, 100, 100);
  assert.deepEqual(bounds, { left: 20, right: 80, top: 5, bottom: 35, width: 100, height: 100 });
  const framed = frameBrain(bounds, 500, 300, 1.5);
  assert.equal(framed.zoom, 1.5);
  assert.equal(framed.x, 0);
  assert.equal(framed.y, 135);
  assert.equal(brainBounds(new Uint8Array(100), 10, 10), null);
  const alpha = new Uint8ClampedArray(16);
  alpha[0] = 255; // Bright tissue outside the mask must not influence framing.
  alpha[15] = 255;
  assert.deepEqual(brainBounds(alpha, 2, 2, 4, 3), { left: 1, top: 1, right: 2, bottom: 2, width: 2, height: 2 });
});

test("maximum brain zoom keeps the whole mask inside a resized viewport", () => {
  const bounds = { left: 5, right: 95, top: 10, bottom: 70, width: 100, height: 100 };
  for (const [width, height] of [[300, 200], [200, 400], [600, 150]]) {
    const frame = frameBrain(bounds, width, height, 3);
    const pixelsPerVoxel = Math.min(width / 100, height / 100);
    assert.ok((bounds.right - bounds.left) * pixelsPerVoxel * frame.zoom <= width);
    assert.ok((bounds.bottom - bounds.top) * pixelsPerVoxel * frame.zoom <= height);
    assert.ok(frame.zoom <= 3);
  }
});

test("comparison defaults to the reference and first modality with separate controls", () => {
  const html = render();
  assert.equal((html.match(/class="comparison-pane"/g) ?? []).length, 2);
  assert.match(html, /aria-label="Reference"/);
  assert.match(html, /aria-label="T1 map"/);
  assert.match(html, /value="10"/);
  assert.match(html, /value="90"/);
  assert.match(html, /aria-busy="true"/);
  assert.doesNotMatch(html, /\/original.webp/);
  assert.equal((html.match(/aria-label="Slice zoom"/g) ?? []).length, 2);
});

test("missing selected modalities fall back to the reference without throwing", () => {
  const html = render({ activeId: "deleted", modalities: [] });
  assert.equal((html.match(/aria-label="Reference"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /type="number"/);
});

test("registration QC uses the native RARE reference and independent blend control", () => {
  const html = render({ qcEnabled: true, qcRevision: "atlas-1" });
  assert.match(html, /registration-qc/);
  const blendId = html.match(/<label for="([^"]+)">Allen overlay<\/label>/)?.[1];
  assert.ok(blendId);
  assert.ok(html.includes(`id="${blendId}" type="range"`));
  assert.match(html, /value="50"/);
  assert.match(html, /\/api\/import\/viewer\/slices\/coronal\/coronal-012.webp/);
  assert.doesNotMatch(html, /comparison-pane/);
  assert.doesNotMatch(html, /\/original.webp/);
});
