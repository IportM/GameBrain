import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compiledModule } from "./render-module.mjs";

let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser check. */ }
const { default: MyDataDialog } = await import(compiledModule(new URL("../src/MyDataDialog.tsx", import.meta.url)));
const { default: PerformanceDialog } = await import(compiledModule(new URL("../src/PerformanceDialog.tsx", import.meta.url)));
const { default: DissectionImportPanel } = await import(compiledModule(new URL("../src/DissectionImportPanel.tsx", import.meta.url)));
const { viewerPerformance } = await import(compiledModule(new URL("../src/viewerPerformance.ts", import.meta.url)));

test("data and performance dialogs fit desktop and mobile using synthetic data only", { skip: !playwright }, async () => {
  const browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const output = new URL("../../.tmp-registration/interface-review/", import.meta.url);
  await mkdir(output, { recursive: true });
  const noop = () => {};
  const hub = renderToStaticMarkup(createElement(MyDataDialog, {
    image: { fileName: "synthetic_subject_reference_with_a_long_file_name.nii.gz", viewerManifest: {}, hasViewerAssets: true },
    registration: { status: "completed", hasNativeAssets: true }, busy: false,
    modalities: [{ id: "t1", name: "Synthetic T1 map", sourceFile: "synthetic_multisession_quantitative_map.nii.gz" }],
    spaces: { activeId: "fa", limit: 5, spaces: [{ id: "fa", name: "Synthetic_FA_reference_with_a_very_long_filename.nii.gz", kind: "scalar" }, { id: "rare", name: "Synthetic RARE", kind: "anatomical" }] },
    onClose: noop, onViewReference: noop, onImportSpace: noop, onAdd: noop, onRegistration: noop, onDeleteReference: noop, onViewModality: noop, onDeleteModality: noop,
  }));
  viewerPerformance.start("Dissection slider", 0, null);
  viewerPerformance.frame(16); viewerPerformance.frame(70);
  viewerPerformance.stop(20000, null);
  const performance = renderToStaticMarkup(createElement(PerformanceDialog, { onClose: noop }));
  const meshPanel = renderToStaticMarkup(createElement(DissectionImportPanel, { disabled: false, onClose: noop, onOpen: async () => {}, onStop: noop }));
  const mesh = `<div class="registration-overlay"><section class="registration-dialog data-import-dialog" role="dialog"><header class="registration-dialog-header"><h2>Import data</h2></header><label class="data-import-kind">Data type<select><option>Dissection mesh</option></select></label>${meshPanel}</section></div>`;
  try {
    for (const [label, html] of [["my-data", hub], ["performance", performance], ["dissection-import", mesh]]) {
      for (const width of [1280, 390, 320]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        await page.setContent(`<html><head><style>${styles}</style></head><body><main class="app-shell">${html}</main></body></html>`);
        const overflow = await page.evaluate(() => [...document.querySelectorAll(".registration-dialog, .my-data-row, .performance-results")]
          .filter((element) => element.scrollWidth > element.clientWidth + 2).map((element) => element.className));
        assert.deepEqual(overflow, [], `${label} at ${width}px`);
        const dialog = await page.locator("[role=dialog]").boundingBox();
        assert.ok(dialog.x >= 0 && dialog.x + dialog.width <= width + 1);
        await page.screenshot({ path: fileURLToPath(new URL(`${label}-${width}.png`, output)) });
        await page.close();
      }
    }
  } finally { await browser.close(); }
});

test("the browser recorder starts, measures synthetic work and stops without loading application data", { skip: !playwright }, async () => {
  const browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  try {
    const page = await browser.newPage();
    await page.setContent("<html><body>Performance recorder synthetic test</body></html>");
    const moduleUrl = compiledModule(new URL("../src/viewerPerformance.ts", import.meta.url));
    await page.evaluate(async (url) => {
      globalThis.syntheticRecorder = await import(url);
      globalThis.syntheticRecorder.startPerformanceRecording("Modality switch");
      await globalThis.syntheticRecorder.measureViewerLoad("modality-slice", () => new Promise(resolve => setTimeout(resolve, 20)));
    }, moduleUrl);
    await page.waitForTimeout(300);
    const report = await page.evaluate(() => globalThis.syntheticRecorder.stopPerformanceRecording());
    assert.ok(report.duration_ms >= 300);
    assert.ok(report.ui_frame_intervals.samples > 0);
    assert.equal(report.loads[0].kind, "modality-slice");
    assert.equal(report.pending_loads_at_stop, 0);
    assert.doesNotMatch(JSON.stringify(report), /source_file|\.nii|\/Users\//);
    await page.close();
  } finally { await browser.close(); }
});
