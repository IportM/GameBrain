import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import { build } from "vite";
let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional synthetic browser test. */ }

test("mapped native signal is visible in 2D/3D, moves with the camera and can be hidden", { skip: !playwright }, async () => {
  const path = (name) => fileURLToPath(new URL(`../src/${name}`, import.meta.url)).replaceAll("\\", "/");
  const affine = [[.2, 0, 0, 1], [0, .3, 0, 2], [0, 0, .4, -1], [0, 0, 0, 1]];
  const grid = { shape: [8, 8, 8], spacing_mm: [.2, .3, .4], affine_mm: affine, window: [0, 1], image_kind: "scalar", assumed_mm: true };
  const entry = `import React,{useState,useRef} from 'react'; import {createRoot} from 'react-dom/client';
    import Viewer from ${JSON.stringify(path("NativeViewer.tsx"))}; import {initializeNativeSpaceContext} from ${JSON.stringify(path("nativeSpaceContext.ts"))}; import ${JSON.stringify(path("styles.css"))};
    import {SliceToolbar} from ${JSON.stringify(path("SliceToolbar.tsx"))};
    sessionStorage.clear(); localStorage.setItem('gamebrain:native-space:synthetic',JSON.stringify({version:1,settings:{'native:renderMode':'inspection'}}));
    initializeNativeSpaceContext({activeId:'synthetic',limit:5,spaces:[]});
    const grid=${JSON.stringify(grid)}, manifest={native:grid,import_mode:'native'}, meta={voxel_layout:'ras-native-v1',volume_shape:grid.shape,volume_affine_mm:grid.affine_mm}; const noop=()=>{};
    function Probe(){const [opacity,setOpacity]=useState(1),[visible,setVisible]=useState(true),[plane,setPlane]=useState('coronal'),[indexes,setIndexes]=useState({coronal:4,sagittal:4,axial:4});const views=useRef({});return React.createElement(React.Fragment,null,
      React.createElement('button',{onClick:()=>setOpacity(v=>v?0:1)},'Toggle test signal'),
      React.createElement(Viewer,{manifest,revision:'synthetic',name:'Synthetic FA',rgbRevision:0,tractRevision:0,registrationRevision:'',structures:[],availableRegionIds:[],selections:[],previewRegionId:null,wholeBrainVisible:true,isolatedRegions:null,persistentRegionIds:[],previewHemisphere:'both',bilateralSelection:false,
        onHemispheresReady:noop,onHoverRegion:noop,onSelectRegion:noop,onInspectRegion:noop,cameraViews:views,cameraResetRevision:0,workspaceResetRevision:0,onCenterCamera:noop,annotationsVisible:false,onAnnotationsVisibleChange:noop,sidebarCollapsed:false,onSidebarCollapsedChange:noop,envelopeOpacity:.35,onEnvelopeOpacityChange:noop,slice3DMode:'none',onSlice3DModeChange:noop,clipDirection:'positive',onClipDirectionChange:noop,plane,onPlaneChange:setPlane,indexes,onIndexChange:v=>setIndexes(x=>({...x,[plane]:v})),
        connectivityVisible:visible,onConnectivityVisibleChange:setVisible,
        connectivityControls:React.createElement(SliceToolbar,{inspectionMode:true,orientationVisible:false,viewerSource:'subject',connectivityAvailable:true,connectivityControlsVisible:true,connectivityState:{experimentId:42,metadata:null},connectivityOpacity:opacity,connectivityThreshold:.05,connectivityVisible:visible,projectionVisible:true,injectionVisible:true,onConnectivityVisibleChange:setVisible,onConnectivityOpacityChange:v=>setOpacity(v),onConnectivityThresholdChange:noop,onProjectionVisibleChange:noop,onInjectionVisibleChange:noop}),
        connectivity:visible?{manifest:meta,projectionUrl:'/signal.bin',opacity,threshold:.05}:undefined}));}
    createRoot(document.querySelector('#root')).render(React.createElement(Probe));`;
  const bundle = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
    plugins: [{ name: "native-signal-probe", resolveId(id) { if (id === "virtual:probe") return "\0probe"; }, load(id) { if (id === "\0probe") return entry; } }],
    build: { write: false, minify: false, rollupOptions: { input: "virtual:probe", output: { inlineDynamicImports: true } } } });
  const js = bundle.output.find((item) => item.type === "chunk").code;
  const css = bundle.output.filter((item) => item.type === "asset" && item.fileName.endsWith(".css")).map((item) => item.source).join("\n");
  const volume = Buffer.from(new Float32Array(512).fill(.2).buffer), signal = new Uint8Array(512);
  for (let z = 2; z < 6; z++) for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) signal[x + 8 * (y + 8 * z)] = 150;
  const server = createServer((request, response) => {
    const asset = bundle.output.find((item) => "/" + item.fileName === request.url);
    if (asset) { response.setHeader("Content-Type", asset.fileName.endsWith(".js") ? "text/javascript" : "application/octet-stream"); response.end(asset.type === "chunk" ? asset.code : asset.source); }
    else if (request.url === "/probe.js") { response.setHeader("Content-Type", "text/javascript"); response.end(js); }
    else if (request.url === "/signal.bin") response.end(signal);
    else if (request.url === "/api/import/tractograms") { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify({results:[{id:'synthetic',name:'Synthetic tract',source_file:'synthetic.trk',point_count:2,streamline_count:1,segment_count:1}]})); }
    else if (request.url === "/api/import/tractograms/synthetic/positions.bin") response.end(Buffer.from(new Float32Array([-.7,-1.05,-1.4,.7,-1.05,-1.4]).buffer));
    else if (request.url === "/api/import/tractograms/synthetic/offsets.bin") response.end(Buffer.from(new Uint32Array([0,2]).buffer));
    else if (request.url.startsWith("/api/import/viewer/native-volume.bin")) response.end(volume);
    else if (request.url === "/api/import/envelope") { response.statusCode = 503; response.end(JSON.stringify({message:"Synthetic inspection only"})); }
    else if (request.url.startsWith("/api/")) { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify({ results: [], rgb: null })); }
    else { response.setHeader("Content-Type", "text/html"); response.end(`<style>${css}html,body,#root{height:100%;margin:0}#root{display:flex;flex-direction:column}.native-workspace{flex:1;min-height:0}</style><div id="root"></div><script type="module" src="/probe.js"></script>`); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = []; page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => {
      const canvas = document.querySelector(".native-anatomy-canvas canvas");
      if (!canvas) return false;
      const data = canvas.getContext("2d").getImageData(4, 4, 1, 1).data;
      return data[1] > data[0] + 30;
    });
    const scene = page.locator(".native-scene canvas");
    const output = fileURLToPath(new URL("../../.tmp-registration/slice-settings/", import.meta.url));
    await mkdir(output, { recursive: true });
    const coloredPixels = async () => page.evaluate(async (base64) => {
      const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
      const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext("2d"); context.drawImage(image, 0, 0);
      const values = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0; for (let i = 0; i < values.length; i += 4) if (values[i + 1] > values[i] * 1.15 && values[i + 1] > values[i + 2] * 1.05 && values[i + 1] > 40) count++;
      return count;
    }, (await scene.screenshot()).toString("base64"));
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 900 }]) {
      await page.setViewportSize(viewport);
      assert.equal(await page.locator(".native-unit-warning").count(), 0);
      const units = page.locator(".native-unit-notice");
      await units.locator("summary").focus();
      await page.keyboard.press("Enter");
      assert.equal(await units.locator("p").isVisible(), true);
      assert.match(await units.innerText(), /assuming millimetres/);
      await page.keyboard.press("Enter");
      assert.equal(await units.locator("p").isVisible(), false);
      assert.equal(await page.locator(".slice-settings-panel:visible").count(), 0);
      await page.getByRole("button", {name:"Connectivity settings",exact:true}).click();
      assert.equal(await page.getByRole("slider", {name:"Connectivity opacity",exact:true}).isVisible(), true);
      await page.getByRole("button", {name:"Tractograms settings",exact:true}).click();
      assert.equal(await page.locator(".slice-settings-panel:visible").count(), 1);
      assert.equal(await page.getByRole("slider", {name:"Connectivity opacity",exact:true}).isVisible(), false);
      await page.getByRole("slider", {name:"Slice tractogram opacity",exact:true}).fill("0.5");
      const slice = await page.locator(".native-slice-image").boundingBox();
      assert.ok(slice.height > 100, "Settings must leave a usable slice area");
      await page.screenshot({path: `${output}/${viewport.width}-tractograms.png`});
      await page.getByRole("button", {name:"Connectivity settings",exact:true}).click();
      await page.screenshot({path: `${output}/${viewport.width}-connectivity.png`});
      await page.getByRole("button", {name:"Close connectivity settings",exact:true}).click();
      assert.equal(await page.locator(".slice-settings-panel:visible").count(), 0);
      await page.getByRole("button", {name:"Tractograms settings",exact:true}).click();
      assert.equal(await page.getByRole("slider", {name:"Slice tractogram opacity",exact:true}).inputValue(), "0.5");
      await page.getByRole("button", {name:"Close tractograms settings",exact:true}).click();
      await page.getByRole("checkbox", {name:"Connectivity",exact:true}).uncheck();
      assert.equal(await page.getByRole("checkbox", {name:"Tractograms",exact:true}).isChecked(), true);
      await page.getByRole("checkbox", {name:"Connectivity",exact:true}).check();
      assert.ok(await coloredPixels() > 10, "The 3D signal must render on desktop and mobile");
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const before = await scene.screenshot();
    const bounds = await scene.boundingBox();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width / 2 + 70, bounds.y + bounds.height / 2 + 30, { steps: 6 }); await page.mouse.up();
    assert.notDeepEqual(await scene.screenshot(), before);
    await page.getByRole("button", { name: "Toggle test signal" }).click();
    await page.waitForFunction(() => document.querySelector(".native-anatomy-canvas canvas").getContext("2d").getImageData(4, 4, 1, 1).data[1] === 51);
    assert.equal(await coloredPixels(), 0);
    assert.deepEqual(errors, []);
  } finally { if (browser) await browser.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
});
