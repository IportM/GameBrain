// Explicit opt-in benchmark; never uses GameBrain's import APIs or writes source data.
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { createServer } from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const { values } = parseArgs({ options: {
  obj: { type: "string" }, glb: { type: "string" }, output: { type: "string" },
  runs: { type: "string", default: "3" }, probe: { type: "boolean", default: false },
} });
const runs = Number(values.runs);
if (!values.obj || !values.glb || !values.output || !Number.isInteger(runs) || runs < 1 || runs > 3) throw new Error("Use --obj FILE --glb FILE --output DIRECTORY [--runs 1..3] [--probe].");
const obj = resolve(values.obj), glb = resolve(values.glb), output = resolve(values.output);
if (extname(obj).toLowerCase() !== ".obj" || extname(glb).toLowerCase() !== ".glb") throw new Error("Expected OBJ and GLB inputs.");
if (output === dirname(obj) || output === dirname(glb)) throw new Error("Results must use a separate output directory.");
const manifest = JSON.parse(readFileSync(resolve(dirname(glb), "manifest.json"), "utf8"));
if (manifest.source_file !== basename(obj) || manifest.quality !== "full" || manifest.simplified || manifest.texture_recompressed) throw new Error("Use the matching full-quality GLB manifest, not a navigation preview.");
const mtl = obj.replace(/\.obj$/i, ".mtl");
const texture = resolve(dirname(obj), manifest.texture_file);
if (dirname(texture) !== dirname(obj)) throw new Error("Texture must be a local file next to the OBJ.");
const paths = new Map([[`/assets/${basename(obj)}`, obj], [`/assets/${basename(mtl)}`, mtl], [`/assets/${basename(texture)}`, texture], ["/assets/model.glb", glb]]);
for (const path of paths.values()) if (!existsSync(path)) throw new Error("Missing selected file: " + basename(path));
const low = manifest.bounds[0], high = manifest.bounds[1];
const metadata = { center: low.map((value, i) => (value + high[i]) / 2), extent: Math.max(...low.map((value, i) => high[i] - value)),
  obj_url: `/assets/${basename(obj)}`, mtl_url: `/assets/${basename(mtl)}`, glb_url: "/assets/model.glb" };
const bundled = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
  build: { write: false, minify: false, target: "es2022", rollupOptions: {
    input: fileURLToPath(new URL("mesh-format-benchmark.client.mjs", import.meta.url)), output: { format: "es", inlineDynamicImports: true },
  } } });
const javascript = bundled.output.find((entry) => entry.type === "chunk").code;
const types = { ".obj": "text/plain", ".mtl": "text/plain", ".jpg": "image/jpeg", ".png": "image/png", ".glb": "model/gltf-binary" };
const server = createServer((request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") { response.writeHead(405).end(); return; }
  const path = new URL(request.url, "http://localhost").pathname;
  if (path === "/") { response.setHeader("Content-Type", "text/html"); response.end('<!doctype html><script type="module" src="/benchmark.js"></script>'); return; }
  if (path === "/benchmark.js") { response.setHeader("Content-Type", "text/javascript"); response.end(javascript); return; }
  if (path === "/metadata") { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify(metadata)); return; }
  const file = paths.get(decodeURIComponent(path));
  if (!file) { response.writeHead(404).end(); return; }
  response.setHeader("Content-Type", types[extname(file).toLowerCase()] ?? "application/octet-stream");
  response.setHeader("Content-Length", statSync(file).size);
  const stream = createReadStream(file); stream.on("error", () => response.destroy()); response.on("close", () => stream.destroy()); stream.pipe(response);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const url = `http://127.0.0.1:${server.address().port}/`;
const report = { source: basename(obj), stage: manifest.stage, expected_triangles: manifest.triangles,
  bytes: Object.fromEntries([...paths].map(([key, path]) => [key, statSync(path).size])),
  method: "Fresh Edge process per run; HTTP cache disabled; OS disk cache not cleared; no conversion, preview or simplification. Unlit photographic material for both formats.",
  limitations: "JS heap is not total RAM or VRAM. Attribute bytes describe arrays, not allocated GPU memory. Headless cadence may differ from the interactive application.", results: [] };
await mkdir(output, { recursive: true });
try {
  const order = values.probe ? ["probe"] : Array.from({ length: runs }, (_, i) => i % 2 ? ["obj", "glb"] : ["glb", "obj"]).flat();
  for (let index = 0; index < order.length; index++) {
    const format = order[index];
    const browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
      args: ["--enable-precise-memory-info"] });
    try {
      const context = await browser.newContext({ viewport: { width: 1000, height: 750 }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const errors = []; page.on("pageerror", (error) => errors.push(error.message));
      const cdp = await context.newCDPSession(page); await cdp.send("Network.enable"); await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      await page.goto(url); await page.waitForFunction(() => window.benchmarkReady, null, { timeout: 30_000 });
      const capabilities = await page.evaluate(() => window.capabilities);
      if (format === "probe") { report.capabilities = capabilities; console.log(JSON.stringify(capabilities, null, 2)); continue; }
      console.log(`[RUN] ${index + 1}/${order.length} ${format.toUpperCase()} ${capabilities.renderer}`);
      await page.evaluate((format) => { window.benchmarkFailure = null; void window.runBenchmark(format).catch((error) => { window.benchmarkFailure = String(error); }); }, format);
      await page.waitForFunction(() => window.benchmarkResult || window.benchmarkFailure, null, { timeout: 240_000 });
      const failure = await page.evaluate(() => window.benchmarkFailure);
      if (failure) throw new Error(failure);
      const result = await page.evaluate(() => window.benchmarkResult);
      if (result.geometry.triangles !== manifest.triangles) throw new Error("Triangle counts differ from the reference.");
      result.browser_errors = errors;
      result.screenshots = [];
      for (const angle of ["oblique", "dorsal", "side"]) {
        const pixels = await page.evaluate((angle) => window.captureAngle(angle), angle);
        const name = `${index + 1}-${format}-${angle}.png`;
        await page.locator("canvas").screenshot({ path: resolve(output, name) });
        result.screenshots.push({ angle, file: name, ...pixels });
      }
      report.results.push(result);
      console.log(`[OK] ${format} load=${(result.load_and_decode_ms / 1000).toFixed(2)}s first-render=${(result.start_to_first_render_ms / 1000).toFixed(2)}s fps=${result.rotation.average_fps.toFixed(1)}`);
    } catch (error) {
      report.results.push({ format, error: String(error) });
      console.log(`[ERROR] ${format}: ${error}`);
      break;
    } finally { await browser.close(); await writeFile(resolve(output, "results.json"), JSON.stringify(report, null, 2)); }
  }
} finally { server.closeAllConnections(); await new Promise((done) => server.close(done)); }
console.log(`[SAVED] ${resolve(output, "results.json")}`);
