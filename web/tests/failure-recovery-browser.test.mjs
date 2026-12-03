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
      React.createElement('section',{className:'registration-dialog',role:'dialog'},
        React.createElement('header',{className:'registration-dialog-header'},React.createElement('h2',null,'Import dissection')),
        React.createElement(Panel,{disabled:false,onClose:()=>{},onOpen:async()=>{},onStop:()=>{}}))));`;
  const bundle = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
    plugins: [{ name: "error-probe", resolveId(id) { if (id === "virtual:error-probe") return "\0error-probe"; }, load(id) { if (id === "\0error-probe") return entry; } }],
    build: { write: false, minify: false, rollupOptions: { input: "virtual:error-probe", output: { inlineDynamicImports: true } } } });
  const js = bundle.output.find((item) => item.type === "chunk").code;
  const css = bundle.output.filter((item) => item.type === "asset").map((item) => item.source).join("\n");
  let offline = true, begins = 0, remote = { id: null, status: "idle", message: "", logTail: [], existingStages: [] };
  const server = createServer((request, response) => {
    const send = (payload, code = 200) => { response.statusCode = code; response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify(payload)); };
    if (request.url === "/probe.js") { response.setHeader("Content-Type", "text/javascript"); response.end(js); }
    else if (request.url === "/api/dissection/import/status") {
      if (offline) response.destroy(); else send(remote);
    } else if (request.url === "/api/dissection/import/begin") {
      request.resume(); request.on("end", () => { begins++; remote = { ...remote, id: `synthetic-${begins}`, stage: "08", status: "uploading", message: "Uploading", logTail: [], existingStages: [] }; send(remote, 201); });
    } else if (request.url.includes("/files/")) { request.resume(); request.on("end", () => send(remote)); }
    else if (request.url.endsWith("/prepare")) {
      send({ ...remote, status: "running", message: "Preparing" }, 202);
      remote = begins === 1 ? { ...remote, status: "failed", message: "ModuleNotFoundError: No module named 'synthetic_dependency'", logTail: ["Traceback from synthetic preparation"] }
        : { ...remote, status: "completed", message: "Dissection surface ready", existingStages: ["08"] };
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
    await page.getByLabel("Dissection mesh files").setInputFiles({ name: "synthetic_stage_08.glb", mimeType: "model/gltf-binary", buffer: Buffer.from("synthetic, never processed") });
    await page.getByRole("button", { name: "Import mesh", exact: true }).click();
    await page.getByText("A required Python dependency is unavailable.", { exact: true }).waitFor();
    await page.getByText("synthetic_stage_08.glb", { exact: true }).waitFor();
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
    await page.getByRole("button", { name: "Open dissection", exact: true }).waitFor();
    assert.equal(begins, 2);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  }
});
