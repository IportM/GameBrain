import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "vite";

let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser check. */ }

test("React view settings survive RARE / FA switches, refresh and a failed storage write without image imports", { skip: !playwright }, async () => {
  const defaults = {
    viewerSource: "subject", selectedRegions: [], displayedDetailedRegionIds: [],
    nativeSlicePositions: null, sliceIndexesBySource: { allen: { coronal: 2, sagittal: 3, axial: 4 }, subject: { coronal: 1, sagittal: 2, axial: 3 } },
    activePlane: "coronal", cameraViews: {}, activeModalityId: null,
    modalityMin: 0, modalityMax: 1, connectivityVisible: false, connectivityOpacity: .85,
    "native:window:reference": [0, 1], "native:tractVisibility": {}, "native:tractColors": {},
    "native:tractColorMode": "direction", "native:planesVisible": true, "native:atlasBlend": 50,
  };
  const presets = {
    rare: { ...defaults, selectedRegions: [{ id: 7, detailed: true, hemisphere: "left" }], displayedDetailedRegionIds: [7],
      activeModalityId: "T1", modalityMin: 15, modalityMax: 200, activePlane: "sagittal", connectivityVisible: true,
      cameraViews: { subject: { position: [1, 2, 3], target: [0, 1, 0], revision: "rare-grid" } } },
    fa: { ...defaults, selectedRegions: [{ id: 9, detailed: true, hemisphere: "right" }], displayedDetailedRegionIds: [9],
      nativeSlicePositions: { imageKey: "fa-grid", indexes: { coronal: 3, sagittal: 4, axial: 5 } },
      "native:window:reference": [.15, .75], "native:tractVisibility": { bundle: false }, "native:tractColors": { bundle: "#123456" },
      "native:tractColorMode": "bundle", "native:planesVisible": false, "native:atlasBlend": 25,
      cameraViews: { native: { position: [4, 5, 6], target: [1, 0, 1], revision: "fa-grid" } } },
  };
  const contextPath = fileURLToPath(new URL("../src/nativeSpaceContext.ts", import.meta.url)).replaceAll("\\", "/");
  const hookPath = fileURLToPath(new URL("../src/useSpaceSetting.ts", import.meta.url)).replaceAll("\\", "/");
  const entry = `
    import React, { useEffect } from "react";
    import { createRoot } from "react-dom/client";
    import * as spaces from ${JSON.stringify(contextPath)};
    import { useSpaceSetting } from ${JSON.stringify(hookPath)};
    const defaults = ${JSON.stringify(defaults)};
    function Probe() {
      const fields = Object.entries(defaults).map(([key, fallback]) => [key, ...useSpaceSetting(key, key === "displayedDetailedRegionIds" ? new Set() : fallback)]);
      const snapshot = Object.fromEntries(fields.map(([key, value]) => [key, value instanceof Set ? [...value] : value]));
      useEffect(() => {
        window.setPreset = (preset) => { for (const [key, , set] of fields) set(key === "displayedDetailedRegionIds" ? new Set(preset[key]) : preset[key]); };
      });
      return React.createElement("output", { id: "snapshot" }, JSON.stringify(snapshot));
    }
    await spaces.bootstrapNativeSpaces();
    window.activeSpace = spaces.initialNativeSpaces().activeId;
    window.switchSpace = async (id) => {
      if (!spaces.flushSpaceSettings()) { document.querySelector("#error").textContent = "Storage unavailable"; return; }
      const response = await fetch("/api/spaces/" + id + "/activate", { method: "POST" });
      if (!response.ok) throw new Error("Synthetic switch failed");
      spaces.reloadNativeSpace();
    };
    createRoot(document.querySelector("#root")).render(React.createElement(React.StrictMode, null, React.createElement(Probe)));
  `;
  const bundle = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
    plugins: [{ name: "synthetic-space-probe", resolveId(id) { if (id === "virtual:space-probe") return "\0space-probe"; },
      load(id) { if (id === "\0space-probe") return entry; } }],
    build: { write: false, minify: false, target: "esnext",
      rollupOptions: { input: "virtual:space-probe", output: { format: "es", inlineDynamicImports: true } } } });
  const javascript = bundle.output.find((output) => output.type === "chunk").code;
  let active = "rare";
  let switches = 0;
  const server = createServer((request, response) => {
    if (request.url === "/probe.js") { response.setHeader("Content-Type", "text/javascript"); response.end(javascript); return; }
    if (request.url === "/api/spaces") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ activeId: active, limit: 5, spaces: ["rare", "fa"].map((id) => ({ id, name: id })) })); return;
    }
    if (request.url.startsWith("/api/spaces/") && request.method === "POST") {
      assert.equal(request.headers["x-gamebrain-space"], active);
      active = request.url.split("/")[3]; switches++;
      response.end(JSON.stringify({ activeId: active })); return;
    }
    response.setHeader("Content-Type", "text/html");
    response.end('<!doctype html><div id="root"></div><p id="error"></p><script type="module" src="/probe.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    const page = await browser.newPage();
    const errors = []; page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const snapshot = async () => { await page.waitForFunction(() => window.setPreset); return JSON.parse(await page.locator("#snapshot").textContent()); };
    const set = async (preset) => {
      await page.evaluate((value) => window.setPreset(value), preset);
      await page.waitForFunction((value) => document.querySelector("#snapshot").textContent === JSON.stringify(value), preset);
    };
    const switchTo = async (id) => {
      await Promise.all([page.waitForEvent("load"), page.evaluate((value) => window.switchSpace(value), id)]);
      await page.waitForFunction((value) => window.activeSpace === value && window.setPreset, id);
    };
    await snapshot(); await set(presets.rare);
    await switchTo("fa"); assert.deepEqual(await snapshot(), defaults);
    await set(presets.fa);
    for (let i = 0; i < 3; i++) {
      await switchTo("rare"); assert.deepEqual(await snapshot(), presets.rare);
      await switchTo("fa"); assert.deepEqual(await snapshot(), presets.fa);
    }
    await page.reload(); assert.deepEqual(await snapshot(), presets.fa);
    await page.evaluate(() => {
      window.originalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = () => { throw new Error("Synthetic quota failure"); };
    });
    await set({ ...presets.fa, connectivityOpacity: .25 });
    const count = switches;
    await page.evaluate(() => window.switchSpace("rare"));
    assert.equal(await page.locator("#error").textContent(), "Storage unavailable");
    assert.equal(switches, count); assert.equal(active, "fa");
    await page.evaluate(() => { Storage.prototype.setItem = window.originalSetItem; });
    await switchTo("rare"); assert.deepEqual(await snapshot(), presets.rare);
    await switchTo("fa"); assert.equal((await snapshot()).connectivityOpacity, .25);
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  }
});
