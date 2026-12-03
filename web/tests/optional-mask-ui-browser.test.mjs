import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { compiledModule } from "./render-module.mjs";
const { INITIAL_CONNECTIVITY_STATE, INITIAL_ALLEN_REGISTRATION_STATE, INITIAL_MODALITY_STATE } = await import(compiledModule(new URL("../src/data.ts", import.meta.url)));
let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional, read-only browser check. */ }

test("the actual app offers unmasked slices and late T2 mask creation without any upload", { skip: !playwright || !process.env.GAMEBRAIN_TEST_URL }, async () => {
  const browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const environment = await (await fetch(new URL("/api/environment", process.env.GAMEBRAIN_TEST_URL))).json();
  const planes = Object.fromEntries(["coronal", "sagittal", "axial"].map((plane) => [plane, { spacing_mm: .1, width_mm: .8, height_mm: .8 }]));
  const fixture = { spaceId: "synthetic-image", status: "completed", startedAt: null, finishedAt: "2026-01-01T12:00:00Z", message: "Ready", logTail: [],
    hasViewerAssets: true, fileName: "Synthetic_T1map.nii.gz", viewerManifest: { mask_available: false, reference_kind: "image", shape: [8, 8, 8],
      spacing_mm: [.1, .1, .1], size_mm: [.8, .8, .8], slice_counts: { coronal: 8, sagittal: 8, axial: 8 }, planes } };
  let writes = 0, brainMeshes = 0;
  const errors = []; page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (request.method() !== "GET") { writes++; await route.fulfill({ status: 409, json: { message: "Synthetic test: writes are blocked" } }); return; }
    const payload = path === "/api/spaces" ? { activeId: "synthetic-image", limit: 5, spaces: [{ id: "synthetic-image", name: "Synthetic_T1map.nii.gz", kind: "image" }] }
      : path === "/api/import/status" ? fixture
        : path === "/api/allen-registration/status" ? INITIAL_ALLEN_REGISTRATION_STATE
          : path === "/api/modalities/status" ? INITIAL_MODALITY_STATE
            : path === "/api/connectivity/status" ? INITIAL_CONNECTIVITY_STATE
              : path === "/api/dissection/stages" ? { series: null }
                : path === "/api/environment" ? environment
                  : path === "/api/tasks/status" ? { running: false, stopping: false, dissection: false } : null;
    if (payload) { await route.fulfill({ json: payload }); return; }
    if (path.startsWith("/api/import/viewer/")) {
      if (path.endsWith("subject.glb")) { brainMeshes++; await route.fulfill({ status: 404 }); return; }
      await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#888"/></svg>' }); return;
    }
    await route.fulfill({ json: { results: [], experiments: [] } });
  });
  try {
    await page.goto(process.env.GAMEBRAIN_TEST_URL);
    await page.getByRole("button", { name: "Imported image", exact: true }).click();
    await page.getByRole("button", { name: "Add T2 anatomical image", exact: true }).waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "Brain only", exact: true }).isEnabled(), false);
    assert.equal(await page.getByRole("button", { name: "Whole brain", exact: true }).isEnabled(), false);
    assert.equal(brainMeshes, 0);
    await page.getByRole("button", { name: "Add T2 anatomical image", exact: true }).click();
    const select = page.locator(".modalities-dialog .import-image-type select");
    await select.waitFor();
    assert.equal(await select.inputValue(), "brain-mask");
    assert.equal(await page.getByRole("button", { name: "Create brain mask", exact: true }).isEnabled(), false);
    await page.getByText(/same subject and session are assumed/).waitFor();
    const output = fileURLToPath(new URL("../../.tmp-registration/optional-mask-ui/", import.meta.url));
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: `${output}/add-t2-mask.png` });
    await select.selectOption("image");
    await page.locator(".modality-name-field input").waitFor();
    await page.locator(".image-workflow button").first().click();
    const importType = page.locator(".registration-dialog .import-image-type select");
    await importType.waitFor();
    assert.equal(await importType.inputValue(), "image");
    await page.setViewportSize({ width: 390, height: 900 });
    assert.equal(await page.locator(".registration-dialog").evaluate((element) => element.scrollWidth > element.clientWidth + 2), false);
    await page.screenshot({ path: `${output}/generic-import-mobile.png` });
    assert.equal(writes, 0);
    assert.deepEqual(errors, []);
  } catch (error) {
    const output = fileURLToPath(new URL("../../.tmp-registration/optional-mask-ui/", import.meta.url));
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: `${output}/failure.png` });
    throw error;
  } finally { await browser.close(); }
});
