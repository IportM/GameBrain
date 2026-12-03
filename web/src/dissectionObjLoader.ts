import { Mesh, MeshBasicMaterial, SRGBColorSpace, TextureLoader, type Group } from "three";
import type { DissectionStage } from "./dissectionData";
import { restoreObjMeshes, type ObjMeshData } from "./dissectionObjGeometry";

function parseObj(blob: Blob, signal: AbortSignal): Promise<ObjMeshData[]> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./dissectionObj.worker.ts", import.meta.url), { type: "module" });
    const finish = () => { signal.removeEventListener("abort", abort); worker.terminate(); };
    const abort = () => { finish(); reject(new DOMException("Cancelled", "AbortError")); };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ meshes: ObjMeshData[]; error?: string }>) => {
      finish();
      if (event.data.error) reject(new Error(event.data.error)); else resolve(event.data.meshes);
    };
    worker.onerror = (event) => { finish(); reject(new Error(event.message || "OBJ decoding failed.")); };
    worker.postMessage(blob);
  });
}

export async function loadDissectionObj(stage: DissectionStage, signal: AbortSignal, progress: (bytes: number) => void): Promise<Group> {
  if (!stage.obj) throw new Error("Original OBJ, MTL and texture are not available for this stage.");
  let received = 0, reported = 0;
  const read = async (url: string) => {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}: Original dissection file unavailable.`);
    if (!response.body) throw new Error("Dissection download is incomplete.");
    const reader = response.body.getReader(), chunks: Uint8Array<ArrayBuffer>[] = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); received += value.byteLength;
        if (received - reported >= 1_000_000) { progress(received); reported = received; }
      }
      return new Blob(chunks, { type: response.headers.get("Content-Type") ?? "application/octet-stream" });
    } finally { await reader.cancel().catch(() => {}); }
  };
  // Sequential reads limit transient memory. Texture URLs come from the server whitelist,
  // not from arbitrary references embedded in an uploaded MTL.
  const obj = await read(stage.obj.model_url);
  await read(stage.obj.material_url);
  const photo = await read(stage.obj.texture_url);
  progress(received);
  signal.throwIfAborted();
  const url = URL.createObjectURL(photo);
  let scene: Group | undefined;
  let texture;
  try {
    texture = await new TextureLoader().loadAsync(url);
    texture.colorSpace = SRGBColorSpace;
    signal.throwIfAborted();
    const meshes = await parseObj(obj, signal);
    signal.throwIfAborted();
    const material = new MeshBasicMaterial({ map: texture, toneMapped: false });
    // Same photographic, unlit display as the prepared GLB; do not multiply vertex colours.
    scene = restoreObjMeshes(meshes, material);
    return scene;
  } catch (error) {
    texture?.dispose();
    scene?.traverse((object) => { if (object instanceof Mesh) object.geometry.dispose(); });
    throw error;
  } finally { URL.revokeObjectURL(url); }
}
