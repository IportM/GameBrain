import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { compiledModule } from "./render-module.mjs";
const { HELP_GUIDES, validHelpProgress, helpPanelPosition } = await import(compiledModule(new URL("../src/helpGuides.ts", import.meta.url)));

test("seven walkthroughs cover the principal workflows with real-control targets and explicit prerequisites", () => {
  assert.deepEqual(HELP_GUIDES.map((guide) => guide.id), ["viewer", "import", "registration", "connectivity", "tractography", "dissection", "values"]);
  for (const guide of HELP_GUIDES) {
    assert.ok(guide.steps.length >= 5 && guide.steps.length <= 10);
    for (const step of guide.steps) {
      assert.ok(step.title && step.text && step.missing && step.targets.length);
      assert.ok(step.targets.every((selector) => !/delete|reset|cancel/i.test(selector)));
    }
  }
  const content = JSON.stringify(HELP_GUIDES);
  assert.match(content, /already anatomically aligned/);
  assert.match(content, /not anatomical validation/);
  assert.match(content, /not reconstructed tissue/);
});

test("folded layer panels remain reachable from the guides and tractography is native-first", () => {
  const connectivity = HELP_GUIDES.find((guide) => guide.id === "connectivity");
  assert.ok(connectivity.steps[4].targets.includes("[data-slice-settings='connectivity']"));
  assert.ok(connectivity.steps.at(-1).targets.includes("[data-slice-settings='connectivity']"));
  const tractography = HELP_GUIDES.find((guide) => guide.id === "tractography");
  assert.deepEqual(tractography.steps[0].targets, ["[data-tour='native-view']"]);
  assert.match(tractography.steps[0].text, /Allen registration is not required/);
  assert.match(tractography.steps[4].text, /red: L\/R, green: A\/P, blue: S\/I/);
  assert.ok(tractography.steps[6].targets.includes("[data-slice-settings='tractograms']"));
  assert.match(readFileSync(new URL("../src/AddNativeDataDialog.tsx", import.meta.url), "utf8"), /data-tour="attached-data-type"/);
});

test("stored progress is bounded to known guides and steps", () => {
  assert.deepEqual(validHelpProgress({ guide: "import", index: 3 }), { guide: "import", index: 3 });
  for (const value of [null, "import", {}, { guide: "unknown", index: 0 }, { guide: "import", index: -1 }, { guide: "import", index: 99 }, { guide: "import", index: .5 }]) assert.equal(validHelpProgress(value), null);
});

test("registration check highlights its own button, then the blend slider, never the modality comparison", () => {
  const step = HELP_GUIDES.find((guide) => guide.id === "registration").steps[3];
  assert.deepEqual(step.targets, [".registration-qc-controls", "[data-tour='check-registration']", "[data-slice-settings='image']"]);
  for (const file of ["App.tsx", "NativeViewer.tsx"]) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    assert.match(source, /data-tour="check-registration"/);
  }
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(app, /compareSlices|setCompareSlices/);
  assert.match(app, /qcEnabled=\{viewerSource === "subject" && registrationQC && subjectAnnotationsAvailable\}/);
});

test("connectivity favours the 3D injection catalogue before selecting and loading a map", () => {
  const steps = HELP_GUIDES.find((guide) => guide.id === "connectivity").steps;
  assert.deepEqual(steps[1].targets, ["[data-tour='explore-injections']"]);
  assert.equal(steps[1].advanceWhen, ".experiment-explorer-panel");
  assert.equal(steps[2].advanceWhen, ".experiment-explorer-selection");
  assert.equal(steps[3].targets[0], "[data-tour='load-experiment-map']");
  assert.match(steps.at(-1).text, /By identifier/);
});

test("value extraction leaves dissection through the native view, never through Import data", () => {
  const steps = HELP_GUIDES.find((guide) => guide.id === "values").steps;
  assert.deepEqual(steps[0].targets, ["[data-tour='native-view']"]);
  assert.equal(steps[0].advanceWhen, "[data-tour='native-view'][aria-pressed='true']");
  assert.match(steps[0].text, /not from dissection meshes/);
  assert.deepEqual(steps[1].targets, ["[data-help-entry='my-data']"]);
  assert.match(steps[2].text, /Allen registration must be Ready/);
  assert.equal(steps[2].advanceWhen, "[data-tour='scalar-volume']");
});

test("help placement stays on desktop and mobile screens, and avoids a compact target when space exists", () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
    const width = Math.min(320, viewport.width - 24), height = 330;
    for (const target of [null, { left: 20, right: 120, top: 20, bottom: 60 }, { left: viewport.width - 110, right: viewport.width - 10, top: viewport.height - 70, bottom: viewport.height - 10 }]) {
      const position = helpPanelPosition(target, width, height, viewport);
      assert.ok(position.left >= 12 && position.top >= 12);
      assert.ok(position.left + width <= viewport.width - 12);
      assert.ok(position.top + height <= viewport.height - 12);
    }
  }
  assert.equal(helpPanelPosition({ left: 20, right: 120, top: 20, bottom: 60 }, 320, 330, { width: 1440, height: 900 }).left, 132);
});

test("help never calls imports, calculations or element clicks and does not intercept pointer actions", () => {
  const component = readFileSync(new URL("../src/GuidedHelp.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/guidedHelp.css", import.meta.url), "utf8");
  assert.doesNotMatch(component, /\bfetch\s*\(|\.click\s*\(|uploadFile|startRegistration|startConnectivity/);
  assert.match(css, /\.help-target-outline[^}]*pointer-events: none/);
  assert.match(component, /Skip step/);
  assert.match(component, /createPortal/);
});
