import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const width = 1000, height = 750;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(width, height); renderer.setPixelRatio(1);
renderer.setClearColor("#0f1412");
document.body.style.cssText = "margin:0;background:#0f1412";
document.body.appendChild(renderer.domElement);
const gl = renderer.getContext();
const debug = gl.getExtension("WEBGL_debug_renderer_info");
window.capabilities = {
  renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
  vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
  max_texture_size: renderer.capabilities.maxTextureSize,
  width, height, dpr: 1, user_agent: navigator.userAgent,
};
window.benchmarkReady = true;

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const heap = () => performance.memory?.usedJSHeapSize ?? null;
const quantile = (values, q) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))];

function checksum() {
  const pixels = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  let foreground = 0, sum = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] > 45 || pixels[i + 1] > 45 || pixels[i + 2] > 45) foreground++;
    sum += pixels[i] + pixels[i + 1] + pixels[i + 2];
  }
  return { foreground_pixels: foreground, rgb_sum: sum };
}

window.runBenchmark = async (format) => {
  performance.clearResourceTimings();
  const metadata = await fetch("/metadata").then((response) => response.json());
  const scene = new THREE.Scene();
  const group = new THREE.Group(); scene.add(group);
  const center = new THREE.Vector3().fromArray(metadata.center);
  const extent = metadata.extent;
  const camera = new THREE.PerspectiveCamera(40, width / height, extent / 1000, extent * 20);
  camera.up.set(0, 0, 1);
  const position = (offset) => { camera.position.fromArray(offset).multiplyScalar(extent); camera.lookAt(0, 0, 0); };
  position([1.1, -1.3, .9]);
  let pending = 0;
  const waiters = [], errors = [];
  const manager = new THREE.LoadingManager();
  const startItem = manager.itemStart.bind(manager), endItem = manager.itemEnd.bind(manager);
  manager.itemStart = (url) => { pending++; startItem(url); };
  manager.itemEnd = (url) => { endItem(url); if (--pending === 0) for (const resolve of waiters.splice(0)) resolve(); };
  manager.onError = (url) => errors.push(url);
  const started = performance.now(), initialHeap = heap();
  let root;
  if (format === "obj") {
    const materials = await new MTLLoader(manager).loadAsync(metadata.mtl_url);
    materials.preload();
    root = await new OBJLoader(manager).setMaterials(materials).loadAsync(metadata.obj_url);
  } else {
    root = (await new GLTFLoader(manager).loadAsync(metadata.glb_url)).scene;
  }
  if (pending) await new Promise((resolve) => waiters.push(resolve));
  if (errors.length) throw new Error("Missing resources: " + errors.join(", "));
  const loaded = performance.now();
  const geometries = new Set(), buffers = new Set(), textures = new Set(), oldMaterials = new Set();
  let triangles = 0, vertices = 0, attributeBytes = 0;
  root.traverse((object) => {
    if (!object.isMesh) return;
    const geometry = object.geometry;
    if (!geometries.has(geometry)) {
      geometries.add(geometry);
      const positions = geometry.getAttribute("position");
      vertices += positions.count;
      triangles += (geometry.index?.count ?? positions.count) / 3;
      for (const attribute of [...Object.values(geometry.attributes), ...(geometry.index ? [geometry.index] : [])]) {
        const array = attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array;
        if (!buffers.has(array)) { buffers.add(array); attributeBytes += array.byteLength; }
      }
    }
    // Both formats use the application's photographic, unlit presentation.
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const normalized = materials.map((material) => {
      oldMaterials.add(material);
      const map = material.map;
      if (map) { map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); textures.add(map); }
      return new THREE.MeshBasicMaterial({ map, color: 0xffffff, vertexColors: false, side: THREE.FrontSide, toneMapped: false });
    });
    object.material = Array.isArray(object.material) ? normalized : normalized[0];
  });
  const bounds = new THREE.Box3().setFromObject(root);
  root.position.sub(center); group.add(root);
  const drawStarted = performance.now();
  renderer.render(scene, camera); gl.finish();
  const firstRenderDone = performance.now();
  const pixelCheck = checksum();
  if (pixelCheck.foreground_pixels < 1000 || textures.size === 0) throw new Error("Blank or untextured render.");
  window.captureAngle = (angle) => {
    const offsets = { oblique: [1.1, -1.3, .9], dorsal: [0, 0, 2.2], side: [0, -2.2, .15] };
    group.rotation.z = 0; position(offsets[angle]); renderer.render(scene, camera); gl.finish();
    return checksum();
  };
  // Warm shaders/texture upload before measuring identical rotating camera work.
  for (let i = 0; i < 10; i++) { await frame(); renderer.render(scene, camera); }
  const intervals = [], submits = [];
  let previous = await frame();
  for (let i = 0; i < 180; i++) {
    const now = await frame(); intervals.push(now - previous); previous = now;
    group.rotation.z = i * Math.PI * 2 / 180;
    const begin = performance.now(); renderer.render(scene, camera); submits.push(performance.now() - begin);
  }
  const resources = performance.getEntriesByType("resource").filter((entry) => entry.name.includes("/assets/"))
    .map((entry) => ({ name: new URL(entry.name).pathname, duration_ms: entry.duration, transfer_bytes: entry.transferSize, body_bytes: entry.encodedBodySize }));
  window.benchmarkResult = {
    format, capabilities: window.capabilities, load_and_decode_ms: loaded - started,
    first_render_finish_ms: firstRenderDone - drawStarted, start_to_first_render_ms: firstRenderDone - started,
    geometry: { triangles, vertices, attribute_array_bytes: attributeBytes, mesh_count: geometries.size,
      bounds: [bounds.min.toArray(), bounds.max.toArray()] },
    textures: [...textures].map((texture) => ({ width: texture.image?.width, height: texture.image?.height })),
    heap_bytes: { before: initialHeap, after: heap() }, resources, pixel_check: pixelCheck,
    rotation: { frames: intervals.length, average_fps: 1000 / (intervals.reduce((sum, value) => sum + value, 0) / intervals.length),
      median_interval_ms: quantile(intervals, .5), p95_interval_ms: quantile(intervals, .95),
      median_submit_ms: quantile(submits, .5), p95_submit_ms: quantile(submits, .95) },
    renderer_last_pass: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles },
  };
  return window.benchmarkResult;
};
