import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser test. */ }

test("the shared dissection viewer switches OBJ/GLB without resetting the stage", { skip: !playwright }, async () => {
  const viewer = fileURLToPath(new URL("../src/DissectionViewer.tsx", import.meta.url)).replaceAll("\\", "/");
  const styles = fileURLToPath(new URL("../src/styles.css", import.meta.url)).replaceAll("\\", "/");
  const stage = { name: "Synthetic", source_file: "synthetic.obj", triangles: 1, vertices: 3,
    bounds: [[0, 0, 0], [1, .1, 1]], texture_size: [1, 1], texture_sha256: "synthetic", bytes: 0, model_url: "/model.glb",
    obj: { model_url: "/source.obj", material_url: "/source.mtl", texture_url: "/photo.png", bytes: 200 } };
  const positions = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]).buffer);
  const json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }], materials: [{ extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorFactor: [1, .7, .4, 1] } }],
    extensionsUsed: ["KHR_materials_unlit"], buffers: [{ byteLength: positions.length }], bufferViews: [{ buffer: 0, byteLength: positions.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 0, 1] }] }));
  const padded = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const header = Buffer.alloc(20); header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + padded.length + positions.length, 8);
  header.writeUInt32LE(padded.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  const bin = Buffer.alloc(8); bin.writeUInt32LE(positions.length); bin.writeUInt32LE(0x004e4942, 4);
  const glb = Buffer.concat([header, padded, bin, positions]); stage.bytes = glb.length;
  const stages = ["01", "02"].map((id) => ({ ...stage, stage: id, boundary_url: `/boundary-${id}`,
    preview: { ...stage, stage: id, obj: { ...stage.obj, model_url: "/preview.obj" } } }));
  const entry = `import React, {useState, useRef} from 'react'; import {createRoot} from 'react-dom/client';
    import Viewer from ${JSON.stringify(viewer)}; import ${JSON.stringify(styles)};
    const series = ${JSON.stringify({ id: "synthetic", revision: "1", stages })};
    function Probe() { const [format,setFormat]=useState('glb'); const views=useRef({});
      return React.createElement(React.Fragment,null,
        React.createElement('button',{onClick:()=>setFormat('glb')},'Dissection GLB'),
        React.createElement('button',{onClick:()=>setFormat('obj')},'Dissection OBJ'),
        React.createElement(Viewer,{series,format,cameraViews:views,resetRevision:0,onCenter:()=>{},collapsed:false,onCollapse:()=>{}})); }
    createRoot(document.querySelector('#root')).render(React.createElement(Probe));`;
  const bundle = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
    plugins: [{ name: "format-probe", resolveId(id) { if (id === "virtual:format-probe") return "\0format-probe"; }, load(id) { if (id === "\0format-probe") return entry; } }],
    build: { write: false, minify: false, rollupOptions: { input: "virtual:format-probe", output: { inlineDynamicImports: true } } } });
  const js = bundle.output.find((item) => item.type === "chunk").code;
  const css = bundle.output.filter((item) => item.type === "asset" && item.fileName.endsWith(".css")).map((item) => item.source).join("\n");
  const assets = new Map(bundle.output.filter((item) => item.type === "asset").map((item) => [`/${item.fileName}`, item.source]));
  let objReads = 0;
  let previewReads = 0;
  let failFullObj = false;
  const server = createServer((request, response) => {
    if (assets.has(request.url)) { response.setHeader("Content-Type", request.url.endsWith(".js") ? "text/javascript" : "text/css"); response.end(assets.get(request.url)); }
    else if (request.url === "/probe.js") { response.setHeader("Content-Type", "text/javascript"); response.end(js); }
    else if (request.url.startsWith("/boundary-")) {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ version: 1, stage: request.url.slice(-2), model_bytes: glb.length, texture_sha256: "synthetic", filled: false,
        candidates: [1, 2].map((id) => ({ id, closed_loop: false, segments: 1, positions: [0, 0, id / 4, .5, 0, id / 4] })) }));
    }
    else if (request.url === "/model.glb") response.end(glb);
    else if (request.url === "/source.obj" || request.url === "/preview.obj") {
      const body = "v 0 0 0\nv 1 0 0\nv 0 0 1\nvt 0 0\nvt 1 0\nvt 0 1\nf 1/1 2/2 3/3\n";
      if (request.url === "/source.obj") {
        objReads++;
        if (failFullObj) { response.statusCode = 404; response.end("Missing synthetic asset"); }
        else setTimeout(() => response.end(body), 1000);
      }
      else { previewReads++; response.end(body); }
    }
    else if (request.url === "/source.mtl") response.end("newmtl photo\nmap_Kd photo.png\n");
    else if (request.url === "/photo.png") { response.setHeader("Content-Type", "image/svg+xml"); response.end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="#ffb366"/></svg>'); }
    else { response.setHeader("Content-Type", "text/html"); response.end(`<style>${css} html,body,#root{height:100%;margin:0}.viewer{height:calc(100% - 35px)}</style><div id="root"></div><script type="module" src="/probe.js"></script>`); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = []; page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByText("GLB · Full resolution", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Next dissection stage" }).click();
    await page.waitForFunction(() => document.querySelector("#dissection-stage").value === "1");
    await page.getByRole("button", { name: "Dissection OBJ", exact: true }).click();
    await page.getByText("OBJ · Navigation preview", { exact: true }).waitFor();
    await page.getByText("OBJ · Full resolution", { exact: true }).waitFor();
    assert.equal(await page.locator("#dissection-stage").inputValue(), "1");
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: "Previous dissection stage" }).click();
    await page.getByText("OBJ · Full resolution", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Next dissection stage" }).click();
    await page.getByText("OBJ · Full resolution", { exact: true }).waitFor();
    assert.equal(objReads, 2, "Two neighbouring OBJ stages should not be downloaded again");
    assert.equal(previewReads, 2, "OBJ navigation previews should remain cached");
    await page.locator("summary", { hasText: "Advanced" }).click();
    await page.getByLabel("Inspect open boundaries").check();
    const contours = page.locator(".dissection-boundary-controls select");
    await page.getByRole("option", { name: "All candidates (2)", exact: true }).waitFor({ state: "attached" });
    assert.equal(await contours.inputValue(), "-1");
    await contours.selectOption("0");
    assert.equal(await contours.inputValue(), "0");
    await contours.selectOption("-1");
    const output = fileURLToPath(new URL("../../.tmp-registration/dissection-formats/", import.meta.url));
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: `${output}/obj.png` });
    await page.getByRole("button", { name: "Dissection GLB", exact: true }).click();
    await page.getByText("GLB · Full resolution", { exact: true }).waitFor();
    assert.equal(await page.locator("#dissection-stage").inputValue(), "1");
    await page.screenshot({ path: `${output}/glb.png` });
    failFullObj = true;
    await page.getByRole("button", { name: "Dissection OBJ", exact: true }).click();
    await page.getByText("A required file is no longer available.", { exact: true }).waitFor();
    await page.getByText("OBJ · Navigation preview", { exact: true }).waitFor();
    assert.equal(await page.locator("#dissection-stage").inputValue(), "1");
    assert.match(await page.locator(".dissection-failure").innerText(), /navigation preview is still available/);
    assert.doesNotMatch(await page.locator(".dissection-failure").innerText(), /HTTP 404/);
    await page.screenshot({ path: `${output}/missing-full-quality.png` });
    failFullObj = false;
    await page.getByRole("button", { name: "Retry full quality", exact: true }).click();
    await page.getByText("OBJ · Full resolution", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  }
});
