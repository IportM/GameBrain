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
    const payload = path === "/api/spaces" ? { activeId: "synthetic-image", limit: 5, spaces: [{ id: "synthetic-image", name: "Synthetic_T1map.nii.gz", kind: "image" }, { id: "synthetic-fa", name: "Synthetic_FA.nii.gz", kind: "native" }] }
      : path === "/api/import/status" ? fixture
        : path === "/api/allen-registration/status" ? INITIAL_ALLEN_REGISTRATION_STATE
          : path === "/api/modalities/status" ? INITIAL_MODALITY_STATE
            : path === "/api/connectivity/status" ? INITIAL_CONNECTIVITY_STATE
              : path === "/api/dissection/stages" ? { series: null }
                : path === "/api/dissection/import/status" ? { id: null, status: "idle", message: "", logTail: [], existingStages: [] }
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
    const quickSpace = page.getByRole("combobox", { name: "Native space", exact: true });
    await quickSpace.waitFor();
    assert.equal(await quickSpace.inputValue(), "synthetic-image");
    assert.equal(await quickSpace.locator("option").count(), 2);
    assert.equal(await quickSpace.isEnabled(), true);
    await page.getByRole("button", { name: "Imported image", exact: true }).click();
    await page.getByRole("button", { name: "Add T2 anatomical image", exact: true }).waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "Brain only", exact: true }).isEnabled(), false);
    assert.equal(await page.getByRole("button", { name: "Whole brain", exact: true }).isEnabled(), false);
    assert.equal(brainMeshes, 0);
    await page.getByRole("button", { name: "Help", exact: true }).click();
    const helpOutput = fileURLToPath(new URL("../../.tmp-registration/guided-help/", import.meta.url));
    await mkdir(helpOutput, { recursive: true });
    await page.screenshot({ path: `${helpOutput}/menu.png` });
    await page.getByRole("button", { name: /Dissection.*Import epochs/ }).click();
    await page.getByRole("heading", { name: "Open your data", exact: true }).waitFor();
    await page.getByRole("button", { name: "My data", exact: true }).click();
    await page.locator(".my-data-dialog").getByRole("button", { name: "Import data", exact: true }).click();
    const dataType = page.getByRole("combobox", { name: "Import data type", exact: true });
    await page.getByRole("heading", { name: "Choose Dissection mesh", exact: true }).waitFor();
    await dataType.selectOption("dissection");
    await page.getByLabel("Dissection mesh files", { exact: true }).waitFor({ state: "attached" });
    assert.equal(await page.locator(".my-data-dialog").count(), 0);
    await page.locator(".help-step").getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("heading", { name: "Select the epoch files", exact: true }).waitFor();
    await page.screenshot({ path: `${helpOutput}/step-desktop.png` });
    let fileChoosers = 0; page.on("filechooser", () => { fileChoosers++; });
    await page.getByRole("button", { name: "Focus highlighted control", exact: true }).click();
    assert.equal(fileChoosers, 0);
    await page.locator(".help-step").getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("Choose your mesh files first. The editable epoch list appears below the picker.", { exact: true }).waitFor();
    assert.equal(await page.locator(".help-step").getByRole("button", { name: "Next", exact: true }).isEnabled(), false);
    assert.equal(await page.getByRole("button", { name: "Skip step", exact: true }).isEnabled(), true);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.waitForFunction(() => {
      const bounds = document.querySelector(".help-step")?.getBoundingClientRect();
      return bounds && bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
    });
    const helpBounds = await page.locator(".help-step").boundingBox();
    assert.ok(helpBounds.x >= 0 && helpBounds.x + helpBounds.width <= 390 && helpBounds.y + helpBounds.height <= 900);
    await page.screenshot({ path: `${helpOutput}/step-mobile.png` });
    await page.getByRole("button", { name: "Minimize walkthrough", exact: true }).click();
    assert.ok((await page.locator(".help-step").boundingBox()).height < 100);
    await page.getByRole("button", { name: "Expand walkthrough", exact: true }).click();
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".help-step").count(), 0);
    assert.equal(await page.locator(".data-import-dialog").count(), 1);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator(".data-import-dialog > header button").click();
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
    await page.locator(".registration-dialog .dialog-close").click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Help", exact: true }).click();
    await page.getByRole("button", { name: /Connectivity.*Find experiments/ }).click();
    await page.locator("[data-tour='connectivity-entry']").click();
    await page.getByRole("heading", { name: "Explore injections in 3D", exact: true }).waitFor();
    await page.locator("[data-tour='explore-injections']").click();
    await page.getByRole("heading", { name: "Choose an injection point", exact: true }).waitFor();
    assert.equal(await page.locator(".experiment-explorer-panel").count(), 1);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Help", exact: true }).click();
    await page.getByRole("button", { name: /Extract values.*Measure registered/ }).click();
    await page.getByRole("heading", { name: "Open a native image", exact: true }).waitFor();
    await page.locator("[data-tour='native-view']").click();
    await page.getByRole("heading", { name: "Open My data", exact: true }).waitFor();
    await page.locator("[data-help-entry='my-data']").click();
    await page.getByRole("heading", { name: "Choose a scalar map", exact: true }).waitFor();
    assert.equal(await page.locator(".my-data-dialog").count(), 1);
    assert.equal(await page.locator(".data-import-dialog").count(), 0);
    await page.keyboard.press("Escape");
    assert.equal(writes, 0);
    assert.deepEqual(errors, []);
  } catch (error) {
    const output = fileURLToPath(new URL("../../.tmp-registration/optional-mask-ui/", import.meta.url));
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: `${output}/failure.png` });
    throw error;
  } finally { await browser.close(); }
});
