import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import { build } from "vite";

let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser check. */ }

test("failed preparation retains synthetic files for retry, and status outages do not silently start another import", { skip: !playwright }, async () => {
  const component = fileURLToPath(new URL("../src/DissectionImportPanel.tsx", import.meta.url)).replaceAll("\\", "/");
  const styles = fileURLToPath(new URL("../src/styles.css", import.meta.url)).replaceAll("\\", "/");
  const entry = `import React from 'react'; import {createRoot} from 'react-dom/client';
    import Panel from ${JSON.stringify(component)}; import ${JSON.stringify(styles)};
    createRoot(document.querySelector('#root')).render(React.createElement('div',{className:'registration-overlay'},
      React.createElement('section',{className:'registration-dialog data-import-dialog',role:'dialog'},
        React.createElement('header',{className:'registration-dialog-header'},React.createElement('h2',null,'Import dissection')),
        React.createElement('label',{className:'data-import-kind'},'Data type',React.createElement('select',null,React.createElement('option',null,'Dissection mesh'))),
        React.createElement(Panel,{disabled:false,onClose:()=>{},onOpen:async()=>{},onStop:()=>{}}))));`;
  const bundle = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
    plugins: [{ name: "error-probe", resolveId(id) { if (id === "virtual:error-probe") return "\0error-probe"; }, load(id) { if (id === "\0error-probe") return entry; } }],
    build: { write: false, minify: false, rollupOptions: { input: "virtual:error-probe", output: { inlineDynamicImports: true } } } });
  const js = bundle.output.find((item) => item.type === "chunk").code;
  const css = bundle.output.filter((item) => item.type === "asset").map((item) => item.source).join("\n");
  let offline = true, begins = 0, remote = { id: null, status: "idle", message: "", logTail: [], existingStages: ["01"] };
  const selections = [];
  const server = createServer((request, response) => {
    const send = (payload, code = 200) => { response.statusCode = code; response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify(payload)); };
    if (request.url === "/probe.js") { response.setHeader("Content-Type", "text/javascript"); response.end(js); }
    else if (request.url === "/api/dissection/import/status") {
      if (offline) response.destroy(); else send(remote);
    } else if (request.url === "/api/dissection/import/begin") {
      let body = ""; request.on("data", (chunk) => { body += chunk; }); request.on("end", () => {
        const selection = JSON.parse(body); selections.push(selection); begins++;
        remote = { ...remote, id: `synthetic-${begins}`, stage: selection.epochs.at(-1).stage, epochs: selection.epochs.map((epoch) => ({ ...epoch, status: "pending" })), status: "uploading", message: "Uploading", logTail: [], existingStages: begins === 1 ? [] : ["08"] }; send(remote, 201);
      });
    } else if (request.url.includes("/files/")) { request.resume(); request.on("end", () => send(remote)); }
    else if (request.url.endsWith("/prepare")) {
      send({ ...remote, status: "running", message: "Preparing" }, 202);
      remote = begins === 1 ? { ...remote, status: "failed", message: "ModuleNotFoundError: No module named 'synthetic_dependency'", logTail: ["Traceback from synthetic preparation"], existingStages: ["08"], epochs: remote.epochs.map((epoch, i) => ({ ...epoch, status: i === 0 ? "completed" : "failed" })) }
        : { ...remote, status: "completed", message: "All dissection epochs ready", existingStages: ["08", "09"], epochs: remote.epochs.map((epoch) => ({ ...epoch, status: "completed" })) };
    } else { response.setHeader("Content-Type", "text/html"); response.end(`<style>${css}</style><div id="root"></div><script type="module" src="/probe.js"></script>`); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = []; page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByText(/Import status is unavailable/).waitFor();
    assert.equal(begins, 0);
    offline = false;
    await page.getByRole("button", { name: "Check status", exact: true }).click();
    await page.getByText(/Import status is unavailable/).waitFor({ state: "detached" });
    await page.getByLabel("Dissection mesh files").setInputFiles(Array.from({ length: 16 }, (_, index) => ({ name: `synthetic_epoch_${String(index + 1).padStart(2, "0")}.glb`, mimeType: "model/gltf-binary", buffer: Buffer.from("synthetic, never processed") })));
    for (const viewport of [{ width: 1280, height: 600 }, { width: 390, height: 650 }]) {
      await page.setViewportSize(viewport);
      const bounds = await page.locator(".data-import-dialog").evaluate((dialog) => {
        const header = dialog.querySelector(".registration-dialog-header").getBoundingClientRect();
        const kind = dialog.querySelector(".data-import-kind").getBoundingClientRect();
        const body = dialog.querySelector(".registration-dialog-body").getBoundingClientRect();
        const footer = dialog.querySelector(".registration-dialog-actions").getBoundingClientRect();
        return { separated: header.bottom <= kind.top + 1 && kind.bottom <= body.top + 1 && body.bottom <= footer.top + 1,
          clipped: dialog.scrollWidth > dialog.clientWidth + 2 };
      });
      assert.equal(bounds.separated, true, "Data type, scrollable content and footer must occupy separate grid rows");
      assert.equal(bounds.clipped, false);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByLabel("Dissection mesh files").setInputFiles(["01", "08", "09"].map((epoch) => ({ name: `synthetic_epoch_${epoch}.glb`, mimeType: "model/gltf-binary", buffer: Buffer.from("synthetic, never processed") })));
    await page.getByText("Epoch 01 already exists. Choose another epoch.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Import epochs", exact: true }).isEnabled(), false);
    await page.getByRole("button", { name: "Remove synthetic_epoch_01.glb from selection", exact: true }).click();
    assert.equal(await page.locator(".dissection-stage-field").count(), 2);
    assert.equal(begins, 0);
    assert.equal(await page.getByRole("textbox", { name: "Epoch for synthetic_epoch_08.glb", exact: true }).inputValue(), "08");
    const secondEpoch = page.getByRole("textbox", { name: "Epoch for synthetic_epoch_09.glb", exact: true });
    await secondEpoch.fill("08");
    assert.equal(await page.getByRole("button", { name: "Import epochs", exact: true }).isEnabled(), false);
    await page.getByText(/listed more than once/).waitFor();
    await secondEpoch.fill("09");
    await page.getByRole("button", { name: "Import epochs", exact: true }).click();
    await page.getByText("A required Python dependency is unavailable.", { exact: true }).waitFor();
    await page.locator(".dissection-epoch-list").getByText("synthetic_epoch_08.glb", { exact: true }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Epoch for synthetic_epoch_08.glb", exact: true }).isEnabled(), false);
    assert.equal(await page.getByRole("button", { name: "Retry import", exact: true }).isEnabled(), true);
    assert.doesNotMatch(await page.locator(".workflow-status").innerText(), /ModuleNotFoundError|Traceback/);
    const output = fileURLToPath(new URL("../../.tmp-registration/failure-recovery/", import.meta.url));
    await mkdir(output, { recursive: true });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.locator(".registration-dialog").evaluate((element) => element.scrollWidth > element.clientWidth + 2);
      assert.equal(overflow, false);
      await page.screenshot({ path: `${output}/failed-import-${width}.png` });
    }
    await page.getByRole("button", { name: "Retry import", exact: true }).click();
    await page.getByText("Dissection surface ready", { exact: true }).waitFor();
    assert.equal(begins, 2);
    assert.deepEqual(selections.map((selection) => selection.epochs.map((epoch) => epoch.stage)), [["08", "09"], ["09"]]);
    assert.deepEqual(selections[1].files.map((file) => file.name), ["synthetic_epoch_09.glb"]);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  }
});
