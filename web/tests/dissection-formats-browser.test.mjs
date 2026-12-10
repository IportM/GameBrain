import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser test. */ }

test("the unified GLB viewer preserves stage navigation, previews, boundaries and retry", { skip: !playwright }, async () => {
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
  const stages = ["01", "02"].map((id) => ({ ...stage, stage: id, model_url: `/model-${id}.glb`, boundary_url: `/boundary-${id}`, closure_url: id === "02" ? "/closure-02" : undefined,
    preview: { ...stage, stage: id, model_url: `/preview-${id}.glb` } }));
  const entry = `import React, {useRef,useState} from 'react'; import {createRoot} from 'react-dom/client';
    import Viewer from ${JSON.stringify(viewer)}; import ${JSON.stringify(styles)};
    const series = ${JSON.stringify({ id: "synthetic", revision: "1", stages })};
    const reference={...series,id:'bradipho-01',name:'Synthetic reference',reference:true,attribution:{label:'Synthetic attribution',url:'https://example.com',license:'Test licence',licenseUrl:'https://example.com'}};
    const left={...reference,id:'bradipho-02',name:'Synthetic left reference',hemisphere:'left'};
    function Probe() { const views=useRef({}),epochs=useRef({}); const [color,setColor]=useState('#929e9e'),[selected,setSelected]=useState('synthetic'),[collapsed,setCollapsed]=useState(false);const current=selected===series.id?series:selected===left.id?left:reference;
      return React.createElement(Viewer,{key:current.id,series:current,cameraViews:views,resetRevision:0,onCenter:()=>{},collapsed,onCollapse:()=>setCollapsed(v=>!v),closureColor:color,onClosureColor:setColor,onPrepareClosure:async()=>{window.requestedClosure=current.reference?'reference':'all'},initialStage:epochs.current[current.id],onEpochChange:stage=>{epochs.current[current.id]=stage},
      specimenControls:React.createElement('label',{className:'dissection-specimen-choice'},'Specimen',React.createElement('select',{'aria-label':'Dissection specimen',value:selected,onChange:event=>setSelected(event.target.value)},React.createElement('option',{value:series.id},'My dissection'),React.createElement('option',{value:reference.id},reference.name),React.createElement('option',{value:left.id},left.name)))}); }
    createRoot(document.querySelector('#root')).render(React.createElement(Probe));`;
  const bundle = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
    plugins: [{ name: "format-probe", resolveId(id) { if (id === "virtual:format-probe") return "\0format-probe"; }, load(id) { if (id === "\0format-probe") return entry; } }],
    build: { write: false, minify: false, rollupOptions: { input: "virtual:format-probe", output: { inlineDynamicImports: true } } } });
  const js = bundle.output.find((item) => item.type === "chunk").code;
  const css = bundle.output.filter((item) => item.type === "asset" && item.fileName.endsWith(".css")).map((item) => item.source).join("\n");
  const assets = new Map(bundle.output.filter((item) => item.type === "asset").map((item) => [`/${item.fileName}`, item.source]));
  let objReads = 0, fullReads = 0;
  let previewReads = 0;
  let failFull = true;
  const annotationPrefix = "/api/dissection/reference/bradipho-01/annotations";
  const annotationRegions = [{id:1,source_label:"AG",name:"AG",acronym:"AG",color:"#ff0000",points:3,triangles:1}];
  const annotationPositions = Buffer.from(new Float32Array([0,0,0,.7,0,0,0,0,.7]).buffer);
  const annotationColors = Buffer.from([255,0,0,255,255,0,0,255,255,0,0,255]);
  const annotationData = Buffer.concat([annotationPositions,annotationColors]);
  const annotationJson = Buffer.from(JSON.stringify({asset:{version:"2.0"},scene:0,scenes:[{nodes:[0]}],nodes:[{name:"region_1",mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0,COLOR_0:1}}]}],
    buffers:[{byteLength:annotationData.length}],bufferViews:[{buffer:0,byteLength:annotationPositions.length},{buffer:0,byteOffset:annotationPositions.length,byteLength:annotationColors.length}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:"VEC3",min:[0,0,0],max:[.7,0,.7]},{bufferView:1,componentType:5121,count:3,type:"VEC4",normalized:true}]}));
  const annotationPadded=Buffer.concat([annotationJson,Buffer.alloc((4-annotationJson.length%4)%4,32)]);
  const annotationHeader=Buffer.alloc(20);annotationHeader.writeUInt32LE(0x46546c67,0);annotationHeader.writeUInt32LE(2,4);annotationHeader.writeUInt32LE(28+annotationPadded.length+annotationData.length,8);annotationHeader.writeUInt32LE(annotationPadded.length,12);annotationHeader.writeUInt32LE(0x4e4f534a,16);
  const annotationBin=Buffer.alloc(8);annotationBin.writeUInt32LE(annotationData.length);annotationBin.writeUInt32LE(0x004e4942,4);
  const annotationGlb=Buffer.concat([annotationHeader,annotationPadded,annotationBin,annotationData]);
  const tractPrefix = "/api/dissection/reference/bradipho-01/tractography";
  let bundleReads = 0, bundlePreviewReads = 0, bundleFullReads = 0;
  const tractBundle = {preparation_version:1,specimen:"bradipho-01",collection:"HCP842",bundle:"AF",source_file:"spc-01_hem-R_HCP842_tractography_AF.ply",source_sha256:"a".repeat(64),bytes:annotationGlb.length,
    vertices:3,triangles:1,bounds:[[0,0,0],[.7,0,.7]],coordinates:"source-unchanged",colors:"srgb8",geometry:"triangle-surface",units:"unspecified",model_url:`${tractPrefix}/HCP842/AF/model.glb?v=${"a".repeat(64)}`};
  tractBundle.preview={bytes:annotationGlb.length,vertices:3,triangles:1,bounds:tractBundle.bounds,target_triangles:100,source_sha256:tractBundle.source_sha256,
    simplified:false,method:"quadric-edge-collapse",visual_only:true,model_url:`${tractPrefix}/HCP842/AF/preview.glb?v=${tractBundle.source_sha256}:100:${annotationGlb.length}:1`};
  const server = createServer((request, response) => {
    const leftPrefix="/api/dissection/reference/bradipho-02";
    if(request.url.startsWith(leftPrefix+"/")) {
      response.setHeader("Content-Type","application/json");
      if(request.url===leftPrefix+"/tractography") response.end(JSON.stringify({bundles:[tractBundle]}).replaceAll("bradipho-01","bradipho-02").replaceAll("spc-01_hem-R","spc-02_hem-L"));
      else if(request.url===leftPrefix+"/annotations") response.end(JSON.stringify({atlases:[{id:"manual_gyral",name:"Manual gyral annotations",epochs:["01","02"].map(epoch=>({epoch,bytes:annotationGlb.length,revision:"left-synthetic",model_url:`${leftPrefix}/annotations/manual_gyral/${epoch}/model.glb`,manifest_url:`${leftPrefix}/annotations/manual_gyral/${epoch}/manifest.json`}))}]}));
      else if(request.url.endsWith("manifest.json")) response.end(JSON.stringify({preparation_version:1,specimen:"bradipho-02",atlas:"manual_gyral",epoch:request.url.includes("/02/")?"02":"01",bytes:annotationGlb.length,coordinates:"source-unchanged",colors:"srgb8",regions:annotationRegions}));
      else {response.setHeader("Content-Type","model/gltf-binary");response.end(annotationGlb);}
      return;
    }
    if (request.url === tractPrefix) {response.setHeader("Content-Type","application/json");response.end(JSON.stringify({bundles:[tractBundle,{...tractBundle,preview:undefined,collection:"SCIL",source_file:"spc-01_hem-R_SCIL_tractography_AF.ply",model_url:tractBundle.model_url.replace("/HCP842/","/SCIL/")}]}));}
    else if (request.url.startsWith(tractPrefix+"/")) {bundleReads++;if(request.url.includes("/preview.glb"))bundlePreviewReads++;else bundleFullReads++;response.setHeader("Content-Type","model/gltf-binary");response.end(annotationGlb);}
    else if (request.url === annotationPrefix) { response.setHeader("Content-Type","application/json"); response.end(JSON.stringify({atlases:[{id:"manual_gyral",name:"Manual gyral annotations",epochs:["01","02"].map(epoch=>({epoch,bytes:annotationGlb.length,revision:"synthetic",model_url:`${annotationPrefix}/manual_gyral/${epoch}/model.glb`,manifest_url:`${annotationPrefix}/manual_gyral/${epoch}/manifest.json`}))}]})); }
    else if (request.url.startsWith(annotationPrefix+"/")) { const epoch=request.url.includes("/02/")?"02":"01"; if(request.url.endsWith("manifest.json")){response.setHeader("Content-Type","application/json");response.end(JSON.stringify({preparation_version:4,specimen:"bradipho-01",atlas:"manual_gyral",epoch,bytes:annotationGlb.length,coordinates:"source-unchanged",colors:"srgb8",regions:annotationRegions,sampling:{method:"voxel-grid-source-representatives",point_budget:500000,source_points:3,display_points:3},surface:{bytes:annotationGlb.length,region_ids:[1],visual_only:true,method:"nearest-source-to-face-centers",color_method:"matched-source-point-rgba",mapped_triangles:1,total_triangles:1,distance_limit_source_units:.005,source_model_bytes:glb.length,source_file_sha256:"synthetic"}}));}else{response.setHeader("Content-Type","model/gltf-binary");response.end(annotationGlb);} }
    else if (assets.has(request.url)) { response.setHeader("Content-Type", request.url.endsWith(".js") ? "text/javascript" : "text/css"); response.end(assets.get(request.url)); }
    else if (request.url === "/probe.js") { response.setHeader("Content-Type", "text/javascript"); response.end(js); }
    else if (request.url === "/closure-02") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ version: 1, kind: "visual-closure", display_only: true, stage: "02", model_bytes: glb.length, texture_sha256: "synthetic",
        surfaces: [{ candidate_id: 1, positions: [0, 0, 0, 1, 0, 0, 0, 0, 1], indices: [0, 1, 2] }] }));
    }
    else if (request.url.startsWith("/boundary-")) {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ version: 1, stage: request.url.slice(-2), model_bytes: glb.length, texture_sha256: "synthetic", filled: false,
        candidates: [1, 2].map((id) => ({ id, closed_loop: false, segments: 1, positions: [0, 0, id / 4, .5, 0, id / 4] })) }));
    }
    else if (/^\/model-\d+\.glb$/.test(request.url)) {
      fullReads++;
      if (failFull && request.url === "/model-02.glb") { response.statusCode = 404; response.end("Missing synthetic asset"); }
      else response.end(glb);
    }
    else if (/^\/preview-\d+\.glb$/.test(request.url)) { previewReads++; response.end(glb); }
    else if (request.url === "/source.obj" || request.url === "/preview.obj") {
      const body = "v 0 0 0\nv 1 0 0\nv 0 0 1\nvt 0 0\nvt 1 0\nvt 0 1\nf 1/1 2/2 3/3\n";
      if (request.url === "/source.obj") {
        objReads++;
        if (failFull) { response.statusCode = 404; response.end("Missing synthetic asset"); }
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
    await page.locator(".dissection-source", { hasText: /^Full resolution$/ }).waitFor();
    const fillButton = page.getByRole("button", { name: "Fill all epochs", exact: true });
    assert.match(await fillButton.getAttribute("class"), /global-reset-button/);
    await fillButton.click();
    assert.equal(await page.evaluate(() => window.requestedClosure), "all");
    await page.getByRole("button", { name: "Next dissection epoch" }).click();
    await page.waitForFunction(() => document.querySelector("#dissection-stage").value === "1");
    await page.getByText("A required file is no longer available.", { exact: true }).waitFor();
    await page.locator(".dissection-source", { hasText: /^Navigation preview$/ }).waitFor();
    assert.match(await page.locator(".dissection-failure").innerText(), /navigation preview is still available/);
    failFull = false;
    await page.getByRole("button", { name: "Retry full quality", exact: true }).click();
    await page.locator(".dissection-source", { hasText: /^Full resolution$/ }).waitFor();
    const readsAfterRetry = fullReads;
    await page.getByRole("button", { name: "Previous dissection epoch" }).click();
    await page.locator(".dissection-source", { hasText: /^Full resolution$/ }).waitFor();
    await page.getByRole("button", { name: "Next dissection epoch" }).click();
    await page.locator(".dissection-source", { hasText: /^Full resolution$/ }).waitFor();
    assert.equal(fullReads, readsAfterRetry, "Cached stages should not be downloaded again");
    assert.equal(objReads, 0, "OBJ source files must never be fetched by the viewer");
    assert.equal(previewReads, 2, "Navigation previews should remain cached");
    const color = page.getByLabel("Visual closure color", { exact: true });
    await color.evaluate((input) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "#c08040");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(await color.inputValue(), "#c08040");
    await page.getByLabel("Visual closure", { exact: true }).uncheck();
    await page.getByLabel("Visual closure", { exact: true }).check();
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
    assert.equal(await page.locator("#dissection-stage").inputValue(), "1");
    await page.screenshot({ path: `${output}/glb.png` });
    const specimens = page.getByRole("combobox", { name: "Dissection specimen", exact: true });
    await specimens.selectOption("bradipho-01");
    await page.locator(".dissection-source", { hasText: /^Full resolution$/ }).waitFor();
    assert.equal(await page.locator("#dissection-stage").inputValue(), "0");
    await page.getByRole("button", { name: "Fill all epochs", exact: true }).click();
    assert.equal(await page.evaluate(() => window.requestedClosure), "reference");
    assert.equal(await page.locator(".dissection-attribution").isVisible(), true);
    await page.getByRole("tree", {name:"Dissection regions",exact:true}).waitFor();
    assert.equal(await page.getByRole("combobox",{name:"Dissection annotation rendering",exact:true}).inputValue(),"surface");
    const annotationRow = page.getByRole("treeitem").filter({hasText:"AG"});
    const annotationCanvas = page.locator(".dissection-canvas canvas");
    const target = await page.evaluate(async (base64) => {
      const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
      const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext("2d"); context.drawImage(image, 0, 0); const values = context.getImageData(0,0,canvas.width,canvas.height).data;
      let x = 0, y = 0, count = 0; for(let i=0;i<values.length;i+=4) if(values[i]>150 && values[i+1]<100 && values[i+2]<100){x+=(i/4)%canvas.width;y+=Math.floor(i/4/canvas.width);count++;}
      return count ? {x:x/count/canvas.width,y:y/count/canvas.height,count} : null;
    }, (await annotationCanvas.screenshot()).toString("base64"));
    assert.ok(target?.count > 10, "Annotation colours must render");
    const annotationBounds = await annotationCanvas.boundingBox();
    const px=annotationBounds.x+target.x*annotationBounds.width, py=annotationBounds.y+target.y*annotationBounds.height;
    await page.mouse.move(px,py);
    await page.getByRole("tooltip").filter({hasText:"AG"}).waitFor();
    await page.mouse.click(px,py);
    assert.equal(await annotationRow.getAttribute("aria-selected"),"true", "3D click selects the hovered region");
    await page.mouse.click(px,py);
    assert.equal(await annotationRow.getAttribute("aria-selected"),"false", "Clicking again releases the region");
    await annotationRow.getByRole("button").click();
    assert.equal(await annotationRow.getAttribute("aria-selected"),"true");
    await page.getByRole("combobox",{name:"Dissection annotation rendering",exact:true}).selectOption("source");
    await page.waitForFunction(()=>document.querySelector("select[aria-label='Dissection annotation rendering']")?.value === "source");
    assert.equal(await annotationRow.getAttribute("aria-selected"),"true");
    await page.getByRole("combobox",{name:"Dissection annotation rendering",exact:true}).selectOption("surface");
    await page.waitForFunction(()=>document.querySelector("select[aria-label='Dissection annotation rendering']")?.value === "surface");
    await page.getByRole("button", {name:"Isolate",exact:true}).click();
    await page.getByRole("button", {name:"Return",exact:true}).waitFor();
    await page.screenshot({path:`${output}/annotations.png`});
    await page.getByRole("slider", {name:"Dissection annotation opacity",exact:true}).fill("0.4");
    await page.getByRole("checkbox", {name:"Annotations",exact:true}).uncheck();
    await page.getByRole("checkbox", {name:"Annotations",exact:true}).check();
    assert.equal(await annotationRow.getAttribute("aria-selected"),"true");
    await page.keyboard.press("Escape");
    assert.equal(await annotationRow.getAttribute("aria-selected"),"false");
    await page.getByRole("combobox", {name:"Dissection atlas",exact:true}).selectOption("");
    assert.equal(await page.getByRole("tree", {name:"Dissection regions",exact:true}).count(),0);
    assert.equal(bundleReads,0,"Bundles are not downloaded until selected");
    assert.equal(await page.getByRole("button",{name:"Hide all",exact:true}).count(),0,"Only one bulk visibility button is displayed");
    assert.equal(await page.getByRole("checkbox",{name:"Through brain",exact:true}).isChecked(),false,"Normal tissue occlusion is the default");
    const af = page.getByRole("checkbox",{name:"AF",exact:true});
    await page.getByRole("button",{name:"Show all",exact:true}).click();
    await page.getByText("AF: Ready",{exact:true}).waitFor();
    assert.equal(await page.getByRole("button",{name:"Show all",exact:true}).count(),0,"The button switches to Hide all after selection");
    assert.equal(bundleReads,1);
    assert.equal(bundlePreviewReads,1);assert.equal(bundleFullReads,0,"Preview mode does not fetch full-resolution geometry");
    await page.getByRole("slider",{name:"Bundle opacity",exact:true}).fill("0.5");
    await page.getByRole("checkbox",{name:"Through brain",exact:true}).check();
    await page.getByRole("slider",{name:"Bundle opacity",exact:true}).fill("1");
    const bundlePixels=await page.evaluate(async(base64)=>{
      const image=new Image();image.src=`data:image/png;base64,${base64}`;await image.decode();
      const canvas=document.createElement("canvas");canvas.width=image.width;canvas.height=image.height;
      const context=canvas.getContext("2d");context.drawImage(image,0,0);
      const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
      let n=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i]>150&&pixels[i+1]<110&&pixels[i+2]<110)n++;
      return n;
    },(await annotationCanvas.screenshot()).toString("base64"));
    assert.ok(bundlePixels>10,"Source bundle colors must render without an annotation overlay");
    await page.screenshot({path:`${output}/tractography.png`});
    await page.getByRole("button", { name: "Next dissection epoch" }).click();
    await page.locator(".dissection-source", { hasText: /^Full resolution$/ }).waitFor();
    assert.equal(await af.isChecked(),true);
    assert.equal(bundleReads,1,"Epoch changes retain the same source bundle");
    await page.getByRole("button",{name:"Hide all",exact:true}).click();
    assert.equal(await af.isChecked(),false);
    await af.check();
    await page.getByText("AF: Ready",{exact:true}).waitFor();
    assert.equal(bundleReads,2,"Hidden full-size bundles are released, not cached indefinitely");
    await page.getByRole("combobox",{name:"Bundle collection",exact:true}).selectOption("SCIL");
    assert.equal(await af.isChecked(),false,"Changing collection clears the previous selection");
    assert.equal(await page.locator(".dissection-bundle-list input:checked").count(),0);
    await page.getByRole("button",{name:"Show all",exact:true}).waitFor();
    await page.getByRole("combobox",{name:"Bundle collection",exact:true}).selectOption("HCP842");
    assert.equal(await af.isChecked(),false,"Old collection bundles do not reappear selected");
    assert.equal(bundleReads,2,"Switching collections alone never downloads a bundle");
    const quality=page.getByRole("combobox",{name:"Bundle quality",exact:true});
    assert.equal(await quality.inputValue(),"preview");
    await quality.selectOption("full");
    assert.equal(await af.isChecked(),false);
    await af.check();await page.getByText("AF: Ready",{exact:true}).waitFor();
    assert.equal(bundleFullReads,1);
    await quality.selectOption("preview");
    assert.equal(await af.isChecked(),false,"Quality changes unload the previous selection");
    await specimens.selectOption("synthetic");
    assert.equal(await page.locator("#dissection-stage").inputValue(), "1", "Personal epoch is restored independently");
    await page.locator(".dissection-source", { hasText: /^Full resolution$/ }).waitFor();
    const scene = page.locator(".dissection-canvas canvas");
    const surfacePixels = async () => page.evaluate(async (base64) => {
      const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
      const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext("2d"); context.drawImage(image, 0, 0);
      const values = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0; for (let i = 0; i < values.length; i += 4) if (values[i] > 100 && values[i] > values[i + 2] * 1.2) count++;
      return count;
    }, (await scene.screenshot()).toString("base64"));
    assert.ok(await surfacePixels() > 10, "Desktop surface must render");
    const beforeRotation = await scene.screenshot(), bounds = await scene.boundingBox();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width / 2 + 40, bounds.y + bounds.height / 2 + 20, { steps: 6 }); await page.mouse.up();
    assert.notDeepEqual(await scene.screenshot(), beforeRotation);
    await page.setViewportSize({ width: 390, height: 844 });
    const collapse = page.locator(".viewer-sidebar-header .sidebar-toggle").last();
    if (await collapse.isVisible()) await collapse.click();
    const picker = await specimens.boundingBox();
    assert.ok(picker.x >= 0 && picker.x + picker.width <= 392, "Specimen picker must fit the viewport");
    assert.ok((await scene.boundingBox()).height > 100);
    assert.ok(await surfacePixels() > 10, "Mobile surface must render");
    await page.screenshot({ path: `${output}/specimens-mobile.png` });
    await specimens.selectOption("bradipho-01");
    await page.getByRole("checkbox",{name:"AF",exact:true}).check();
    await page.getByText("AF: Ready",{exact:true}).waitFor();
    await page.getByRole("button", {name:"Open 3D panel",exact:true}).click();
    await page.getByRole("tree", {name:"Dissection regions",exact:true}).waitFor();
    await page.getByRole("button", {name:"Collapse 3D panel",exact:true}).click();
    assert.ok(await surfacePixels() > 10, "Annotated specimen must remain visible on mobile");
    await page.screenshot({path:`${output}/annotations-mobile.png`});
    await specimens.selectOption("bradipho-02");
    await page.getByRole("button",{name:"Open 3D panel",exact:true}).click();
    await page.locator(".dissection-source",{hasText:/^Full resolution$/}).waitFor();
    await page.getByRole("combobox",{name:"Bundle collection",exact:true}).waitFor();
    assert.equal(await page.getByRole("checkbox",{name:"AF",exact:true}).isChecked(),false,"Specimen changes release previous bundle selection");
    await page.getByRole("checkbox",{name:"AF",exact:true}).check();
    await page.getByText("AF: Ready",{exact:true}).waitFor();
    const leftRow=page.getByRole("treeitem").filter({hasText:"AG"});
    await leftRow.getByRole("button").click();
    assert.equal(await leftRow.getAttribute("aria-selected"),"true","The left specimen reuses region selection");
    await page.getByRole("button",{name:"Isolate",exact:true}).click();
    await page.getByRole("button",{name:"Return",exact:true}).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await leftRow.getAttribute("aria-selected"),"false");
    await page.getByRole("button",{name:"Collapse 3D panel",exact:true}).click();
    assert.ok(await surfacePixels()>10,"The left specimen and source colors render without mirroring");
    await page.screenshot({path:`${output}/specimen-02-mobile.png`});
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  }
});
